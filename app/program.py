"""Read-only OmegaHive app for a local shard or a remote ASI:chain RPC."""
import asyncio
import hashlib
import http.client
import json
import os
import re
import time
from contextlib import closing
from functools import lru_cache
from urllib.parse import urlsplit

from omega_shard_telemetry import ShardFeed


def rpc_endpoint(url):
    endpoint = urlsplit(url.rstrip("/"))
    host = endpoint.hostname
    if (not host or endpoint.scheme not in {"http", "https"}
            or endpoint.username is not None or endpoint.password is not None or endpoint.query or endpoint.fragment
            or any(c.isspace() for c in url)):
        raise ValueError("Set the remote RPC to an HTTP or HTTPS base URL.")
    return endpoint


def rpc_json(endpoint, path):
    connect = http.client.HTTPSConnection if endpoint.scheme == "https" else http.client.HTTPConnection
    with closing(connect(endpoint.hostname, endpoint.port, timeout=4)) as connection:
        base = endpoint.path.removesuffix("/api") + "/api"
        connection.request("GET", base + path, headers={"Accept": "application/json"})
        with connection.getresponse() as response:
            if response.status != 200:
                raise ValueError(f"RPC returned HTTP {response.status}")
            limit = 2 * 1024 * 1024
            body = response.read(limit + 1)
            if len(body) > limit:
                raise ValueError("RPC response exceeded 2 MiB")
    return json.loads(body)


def rpc_proposals(blocks, shard):
    if not isinstance(blocks, list):
        raise ValueError("Expected a list of block summaries")
    events, validators = {}, set()
    latest = None
    for row in blocks:
        block = row.get("blockInfo") if isinstance(row, dict) else None
        if not isinstance(block, dict) or block.get("shardId") != shard:
            raise ValueError("Invalid block summary or shard identity")
        ref, sender, at, height = (block.get(k) for k in ("blockHash", "sender", "timestamp", "blockNumber"))
        if (not isinstance(ref, str) or not re.fullmatch(r"[a-fA-F0-9]{64}", ref)
                or not isinstance(sender, str) or not re.fullmatch(r"[a-fA-F0-9]{64,132}", sender)
                or type(at) is not int or not 0 <= at < 8640000000000000 or type(height) is not int or height < 0):
            raise ValueError("Invalid block hash, author, timestamp or height")
        ref, sender = ref.lower(), sender.lower()
        events[ref] = {"id": ref, "block": ref, "type": "proposal", "from": sender, "height": height,
                       "at": at, "includedDeploys": block.get("deployCount"), "detail": "Block signed by validator"}
        if latest is None or height > latest["blockNumber"]:
            latest = block
    if latest and isinstance(latest.get("bonds"), list):
        for bond in latest.get("bonds", []):
            key = bond.get("validator") if isinstance(bond, dict) else None
            if isinstance(key, str) and re.fullmatch(r"[a-fA-F0-9]{64,132}", key):
                validators.add(key.lower())
    return events, validators


class RemoteFeed:
    def __init__(self, url, expected=None):
        self.url = url
        self.expected = expected
        self.lock = asyncio.Lock()
        self.cached = None
        self.next_poll = 0
        self.history = {}
        self.identity = None

    async def sample(self):
        now = int(time.time() * 1000)
        data = {"source": "rpc", "at": now, "window": 60, "state": "offline", "nodes": [], "events": [],
                "counts": dict.fromkeys(("proposal", "confirmation", "rejection", "deploy")),
                "queueAccepted": None, "tip": None, "finalized": None}
        try:
            endpoint = rpc_endpoint(self.url)
            status = await asyncio.to_thread(rpc_json, endpoint, "/status")
            if not isinstance(status, dict) or status.get("isReady") is not True:
                raise ValueError("Remote node is not ready")
            network, shard = status.get("networkId"), status.get("shardId")
            if not all(isinstance(s, str) and s for s in (network, shard)):
                raise ValueError("Remote node did not report its network and shard")
            if self.expected and self.expected != (network, shard):
                raise ValueError(f"Chain Wallet expects {self.expected[0]} / {self.expected[1]}. "
                                 f"The observer reports {network} / {shard}. Check the network in Chain Wallet.")
            if self.identity != (network, shard):
                self.history.clear()
                self.identity = (network, shard)
            latest_height = status.get("latestBlockNumber")
            if type(latest_height) is not int:
                latest_height = status.get("lastFinalizedBlockNumber")
            data.update(state="partial", network=network, shard=shard, tip=latest_height,
                        finalized=status.get("lastFinalizedBlockNumber"))
            blocks = await asyncio.to_thread(rpc_json, endpoint, "/blocks/10?view=summary")
            events, validators = rpc_proposals(blocks, shard)
            if type(status.get("latestBlockNumber")) is not int:
                latest_height = max((row["blockInfo"]["blockNumber"] for row in blocks), default=latest_height)
                data["tip"] = latest_height
            self.history.update(events)
            self.history = {k: e for k, e in self.history.items() if now - 60_000 <= e["at"] <= now + 5_000}
            ordered = sorted(self.history.values(), key=lambda e: (e["at"], e["id"]))
            validators.update(e["from"] for e in ordered)
            data["counts"]["proposal"] = len(ordered)
            data.update(state="live", events=ordered[-240:],
                        nodes=[{"id": key, "role": "Validator"} for key in sorted(validators)])
        except (ValueError, OSError, http.client.HTTPException) as exc:
            data["note"] = str(exc)[:240]
        return data

    async def snapshot(self):
        async with self.lock:
            if self.cached is None or time.monotonic() >= self.next_poll:
                self.cached = await self.sample()
                self.next_poll = time.monotonic() + 4
            return self.cached


remote_url = os.getenv("OBSERVATORY_REMOTE_URL")
feed = RemoteFeed(remote_url) if remote_url else ShardFeed()
local_feed = ShardFeed() if remote_url else feed


def operator_swarm(ctx):
    viewer = getattr(ctx, "viewer", None) or {}
    swarm = getattr(ctx, "swarm_id", None)
    if (swarm and viewer.get("swarm_id") == swarm and viewer.get("kind") == "operator"
            and viewer.get("route") == "operator" and viewer.get("local_operator") is True):
        return swarm
    return None


def wallet_networks(swarm):
    # Wallet is optional for standalone installations. These two public reads
    # resolve profiles and the swarm assignment without unlocking any signer.
    try:
        from omega_chain_wallet import Wallet
    except ModuleNotFoundError as exc:
        if exc.name == "omega_chain_wallet":
            return None
        raise
    wallet = Wallet.from_env()
    if not hasattr(wallet, "networks"):
        return None
    return wallet.networks(), wallet.assignments(swarm).network or "host"


@lru_cache(maxsize=16)
def profile_feed(observer, chain, shard):
    host = os.getenv("CHAIN_OBSERVER_URL", "http://127.0.0.1:40453")
    if (observer.startswith("http://") and observer == host.rstrip("/").removesuffix("/api")
            and chain == os.getenv("CHAIN_NETWORK_ID", "testnet") and shard == os.getenv("CHAIN_SHARD_ID", "root")):
        return local_feed
    return RemoteFeed(observer, (chain, shard))


def wallet_unavailable(message):
    return {"at": int(time.time() * 1000), "state": "offline", "events": [], "nodes": [],
            "counts": {}, "note": message, "source": "wallet"}


async def wallet_sample(swarm, focus):
    try:
        catalog = await asyncio.to_thread(wallet_networks, swarm)
    except (ImportError, OSError, RuntimeError, ValueError):
        return wallet_unavailable("Chain Wallet network settings are unavailable. Retrying…")
    if catalog is None:
        return await feed.snapshot()
    profiles, default = catalog
    requested = focus.removeprefix("network:") if isinstance(focus, str) and focus.startswith("network:") else None
    selected = requested or default
    choices = {"profiles": [{"id": key, "name": p.name} for key, p in profiles.items()],
               "default": default, "selected": selected}
    profile = profiles.get(selected)
    if profile is None:
        return {**wallet_unavailable("That wallet network is unavailable. Choose a saved network."),
                "walletNetworks": choices}
    backend = profile_feed(profile.observer, profile.chain, profile.shard)
    sample = await backend.snapshot()
    # Keep histories separate when a saved profile is edited in another tab.
    scope = hashlib.sha256(json.dumps([selected, profile.observer, profile.chain, profile.shard]).encode()).hexdigest()[:20]
    return {"network": profile.chain, "shard": profile.shard, **sample, "scope": scope, "walletNetworks": choices}


def describe():
    return {"contract": "0.1", "actions": [], "relations": [],
            "kinds": [{"id": "shard", "label": "Shard", "role": "other"},
                      {"id": "node", "label": "Node", "role": "other"}]}


async def read_graph(ctx=None, focus=None):
    swarm = operator_swarm(ctx)
    sample = await wallet_sample(swarm, focus) if swarm else await feed.snapshot()
    nodes = [{"kind": "node", "label": n["id"], **n} for n in sample["nodes"]]
    root = {"id": "shard", "kind": "shard", "label": "Shard observatory",
            **{k: v for k, v in sample.items() if k != "nodes"}}
    return {"revision": str(sample["at"]), "title": "Shard observatory", "focus": "shard",
            "items": [root, *nodes], "links": []}


def view(ctx, focus, stage):
    # The live Hive awaits views. Hive's offline contract checker calls view synchronously.
    try:
        asyncio.get_running_loop()
    except RuntimeError:
        return asyncio.run(read_graph(ctx, focus))
    return read_graph(ctx, focus)


def act(ctx, action, items, params):
    return {"status": "refused", "message": "The observatory is read-only."}
