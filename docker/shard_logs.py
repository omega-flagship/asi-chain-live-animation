"""Expose the Docker reads used by the observatory on a private Unix socket."""
import os
import re
import stat
from pathlib import Path

from aiohttp import ClientSession, UnixConnector, web

SOCKET = Path("/run/shard-docker/api.sock")
NODE = re.compile(r"rnode\.(?:validator\d+|bootstrap|readonly\d*)")
QUEUE = re.compile(r"rnode\.deploy-queue\d+")
API = "http://docker"


async def docker_client(app):
    async with ClientSession(connector=UnixConnector(path="/var/run/docker.sock")) as client:
        app["engine"] = client
        yield


async def ping(request):
    async with request.app["engine"].get(API + "/_ping") as response:
        headers = {k: response.headers[k] for k in ("Api-Version", "Docker-Experimental") if k in response.headers}
        return web.Response(status=response.status, headers=headers, body=await response.read())


async def inspect(request):
    name = request.match_info["name"]
    node = NODE.fullmatch(name)
    if not node and not QUEUE.fullmatch(name):
        raise web.HTTPForbidden()
    async with request.app["engine"].get(API + request.path) as response:
        if response.status != 200:
            return web.Response(status=response.status)
        info = await response.json()
    if node:
        # Docker CLI inspects by name, then requests logs using the returned ID.
        request.app["node_ids"][name] = info["Id"]
    return web.json_response({
        "Id": info["Id"], "Name": info["Name"], "Config": {"Tty": info["Config"]["Tty"]},
        "NetworkSettings": {"Ports": info["NetworkSettings"].get("Ports")},
    })


async def logs(request):
    name = request.match_info["name"]
    if not NODE.fullmatch(name) and name not in request.app["node_ids"].values():
        raise web.HTTPForbidden()
    # Keep each read finite, including requests made outside the telemetry adapter.
    params = {k: request.query[k] for k in ("stdout", "stderr", "since", "until") if k in request.query}
    tail = request.query.get("tail", "1800")
    if not re.fullmatch(r"[0-9]{1,6}", tail):
        raise web.HTTPBadRequest()
    params["tail"] = str(min(int(tail), 1800))
    async with request.app["engine"].get(API + request.path, params=params) as upstream:
        response = web.StreamResponse(status=upstream.status, headers={"Content-Type": upstream.content_type})
        await response.prepare(request)
        async for chunk in upstream.content.iter_chunked(65536):
            await response.write(chunk)
        return response


def main():
    if SOCKET.exists() and stat.S_ISSOCK(SOCKET.stat().st_mode):
        SOCKET.unlink()
    # The app accesses this socket through a private, read-only Compose volume.
    os.umask(0o111)
    app = web.Application()
    app["node_ids"] = {}
    app.cleanup_ctx.append(docker_client)
    app.router.add_get("/_ping", ping)
    prefix = r"/{version:v[0-9]+[.][0-9]+}/containers/{name}"
    app.router.add_get(prefix + "/json", inspect)
    app.router.add_get(prefix + "/logs", logs)
    web.run_app(app, path=str(SOCKET), access_log=None)


if __name__ == "__main__":
    main()
