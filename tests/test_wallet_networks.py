import asyncio
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, patch

from app import program


def operator(swarm):
    return SimpleNamespace(swarm_id=swarm, viewer={"kind": "operator", "route": "operator",
                           "local_operator": True, "swarm_id": swarm})


class WalletNetworksTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.profiles = {key: SimpleNamespace(name=name, observer="https://rpc.example.org", chain="chain", shard=key)
                         for key, name in (("host", "Hive"), ("net-a", "Lab"))}
        program.profile_feed.cache_clear()

    async def test_follow_and_manual_selection_are_isolated_and_refresh(self):
        defaults = {"alpha": "net-a", "beta": "host"}
        def catalog(swarm):
            return self.profiles.copy(), defaults[swarm]
        with patch.object(program, "wallet_networks", side_effect=catalog), patch.object(
            program.RemoteFeed, "snapshot", new=AsyncMock(return_value={"nodes": [], "events": [], "at": 1})
        ):
            async def view(swarm, focus=None):
                return (await program.read_graph(operator(swarm), focus))["items"][0]
            auto, manual, other = await asyncio.gather(view("alpha"), view("alpha", "network:host"), view("beta"))
            self.assertEqual([x["walletNetworks"]["selected"] for x in (auto, manual, other)], ["net-a", "host", "host"])
            self.assertNotIn("rpc.example", str(auto))
            defaults["alpha"] = "host"
            self.assertEqual((await view("alpha"))["scope"], manual["scope"])
            self.profiles["host"].observer = "https://new.example.org"
            self.assertNotEqual((await view("alpha"))["scope"], manual["scope"])
            del self.profiles["net-a"]
            removed = await view("alpha", "network:net-a")
            self.assertEqual((removed["state"], removed["events"]), ("offline", []))
            self.assertEqual((await view("alpha", "network:https://bad.invalid"))["state"], "offline")

    async def test_wallet_metadata_is_operator_and_swarm_scoped(self):
        ctx = operator("alpha")
        ctx.viewer["swarm_id"] = "beta"
        with patch.object(program, "wallet_networks") as catalog, patch.object(
            program.feed, "snapshot", new=AsyncMock(return_value={"nodes": [], "events": [], "at": 1})
        ):
            for viewer in (ctx, SimpleNamespace(swarm_id="alpha", viewer={"kind": "person"}), None):
                root = (await program.read_graph(viewer, "network:host"))["items"][0]
                self.assertNotIn("walletNetworks", root)
            catalog.assert_not_called()

    async def test_mismatch_refuses_blocks_and_recovers(self):
        rpc = program.RemoteFeed("https://rpc.example.org", ("chain", "root"))
        with patch.object(program, "rpc_json", side_effect=[
            {"isReady": True, "networkId": "chain", "shardId": "other"},
            {"isReady": True, "networkId": "chain", "shardId": "root"}, [],
        ]) as read:
            mismatch = await rpc.snapshot()
            self.assertEqual((mismatch["state"], read.call_count), ("offline", 1))
            self.assertIn("chain / other", mismatch["note"])
            rpc.next_poll = 0
            self.assertEqual((await rpc.snapshot())["state"], "live")

    def test_only_matching_local_observer_uses_docker(self):
        with patch.dict("os.environ", CHAIN_NETWORK_ID="dev", CHAIN_SHARD_ID="root", CHAIN_OBSERVER_URL="http://127.0.0.1:8080/api"):
            self.assertIs(program.profile_feed("http://127.0.0.1:8080", "dev", "root"), program.local_feed)
            self.assertIsInstance(program.profile_feed("http://127.0.0.1:8090", "dev", "root"), program.RemoteFeed)
