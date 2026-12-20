"""Host a private FaceCam checkout for OpenCam. Only the authenticated phone app is on the LAN."""
import argparse
import asyncio
from pathlib import Path
import ssl
import sys
import threading

def emit(msg):
    try:
        print('OPENCAM ' + msg, flush=True)
    except BrokenPipeError:
        pass

def controls(loop, queue):
    try:
        for line in sys.stdin:
            loop.call_soon_threadsafe(queue.put_nowait, line.strip())
    finally:
        loop.call_soon_threadsafe(queue.put_nowait, 'orphan')

async def run(opts):
    sys.path.insert(0, str(opts.source.resolve()))
    import server as fc
    from aiohttp import web
    if fc.fullq is None or fc.voice_follow is None:
        raise RuntimeError('FaceCam full quality or voice recognition is missing')
    # The Electron control pipe belongs to this host. FFmpeg must not read it.
    run_media = fc.run
    async def no_interactive_input(cmd):
        if Path(cmd[0]).stem.lower() == 'ffmpeg':
            cmd = [cmd[0], '-nostdin', *cmd[1:]]
        return await run_media(cmd)
    fc.run = no_interactive_input
    test = opts.loopback
    opts.takes.mkdir(parents=True, exist_ok=True)
    opts.data.mkdir(parents=True, exist_ok=True)
    fc.configure(['--data', str(opts.data), '--takes', str(opts.takes),
                  '--http-port', '0' if test else '18780', '--https-port', '0' if test else '18743'])
    # A new QR secret for each session. FaceCam keeps its normal server and recordings separate.
    fc.TOKEN = fc.secrets.token_urlsafe(24)
    fc.load_devices()
    if test:
        fc.local_ipv4s = lambda: ['127.0.0.1']
    fc.IPS = fc.local_ipv4s()
    cert, key, _ = fc.ensure_cert(fc.IPS)
    tls = ssl.create_default_context(ssl.Purpose.CLIENT_AUTH)
    tls.load_cert_chain(str(cert), str(key))
    page = (fc.STATIC / 'pc.html').read_text(encoding='utf-8')
    if '<head>' not in page:
        raise RuntimeError('Unsupported FaceCam PC page')
    adapter = Path(__file__).with_name('iphone-page.js').read_text(encoding='utf-8')
    async def pc_page(request):
        return fc.nocache(web.Response(text=page.replace('<head>', '<head><script>' + adapter + '</script>', 1),
                                      content_type='text/html'))
    fc.pc_index = pc_page
    # Start on the lens next to the displayed text even before the PC sends its preferences.
    original_phone = fc.lan_phone
    async def front_camera(req):
        if 'facing' not in req.query:
            raise web.HTTPFound(location=str(req.rel_url.update_query(facing='front')))
        return await original_phone(req)
    fc.lan_phone = front_camera
    # No edits to the original scripts or source recordings in this capture window.
    @web.middleware
    async def capture_only(req, handler):
        if req.path in ('/api/scripts/save', '/api/scripts/create') or req.path.startswith('/api/editor/'):
            raise web.HTTPForbidden()
        return await handler(req)
    local = fc.make_local_app()
    local.middlewares.insert(0, capture_only)
    pc = web.AppRunner(local, access_log=None, shutdown_timeout=1)
    phone = web.AppRunner(fc.make_lan_app(), access_log=None, shutdown_timeout=1)
    await pc.setup()
    await phone.setup()
    try:
        await web.TCPSite(pc, '127.0.0.1', fc.HTTP_PORT).start()
        fc.HTTP_PORT = pc.addresses[0][1]
        fc.LOCAL_ORIGINS = {'http://127.0.0.1:' + str(fc.HTTP_PORT)}
        await web.TCPSite(phone, '127.0.0.1' if test else fc.HTTPS_HOST, fc.HTTPS_PORT, ssl_context=tls).start()
        fc.HTTPS_PORT = phone.addresses[0][1]
        await fc.recover_leftovers()
        fc.RECOVERING = False
        await asyncio.to_thread(fc.voice_follow.get_model)
        queue = asyncio.Queue()
        threading.Thread(target=controls, args=(asyncio.get_running_loop(), queue), daemon=True).start()
        emit('READY ' + str(fc.HTTP_PORT))
        while True:
            command = await queue.get()
            if command == 'orphan':
                break
            if command == 'close':
                if fc.TAKES or any(not job['task'].done() for job in fc.fullq.JOBS.values() if job.get('task')):
                    emit('BUSY')
                else:
                    emit('CLOSING')
                    break
    finally:
        await phone.cleanup()
        await pc.cleanup()

if __name__ == '__main__':
    p = argparse.ArgumentParser()
    for arg in ['source', 'takes', 'data']:
        p.add_argument('--' + arg, type=Path, required=True)
    p.add_argument('--loopback', action='store_true')
    try:
        asyncio.run(run(p.parse_args()))
    except OSError as exc:
        if getattr(exc, 'winerror', 0) == 10048 or exc.errno in (10048, 98):
            emit('INUSE')
        raise
