import asyncio
import unittest
from unittest.mock import patch

from app.program import RemoteFeed, rpc_endpoint


class RemoteTests(unittest.IsolatedAsyncioTestCase):
    async def test_real_block_identity_and_receipt_counts_across_polls(self):
        feed = RemoteFeed("https://rpc.example.org")
        status = {"networkId": "ASItestnet", "shardId": "testnet", "isReady": True,
                  "latestBlockNumber": 19, "lastFinalizedBlockNumber": 16}
        author = "a" * 130
        block = {"blockHash": "1" * 64, "sender": author, "timestamp": 99000,
                 "blockNumber": 19, "shardId": "testnet", "deployCount": 2}
        row = {"blockInfo": block}
        with patch("app.program.time.time", return_value=100), patch("app.program.rpc_json") as read:
            read.side_effect = [status, [row, row]]
            first, same = await asyncio.gather(feed.snapshot(), feed.snapshot())
            self.assertIs(first, same)
            self.assertEqual(read.call_count, 2)
            self.assertEqual(first["counts"], {"proposal": 1, "confirmation": None, "rejection": None, "deploy": None})
            event, = first["events"]
            self.assertEqual((event["from"], event["includedDeploys"]), (author, 2))
            self.assertNotIn("to", event)
            feed.next_poll = 0
            read.side_effect = [status, [row, {"blockInfo": {**block, "blockHash": "2" * 64}}]]
            self.assertEqual((await feed.snapshot())["counts"]["proposal"], 2)
            feed.next_poll = 0
            read.side_effect = [{**status, "shardId": "different"}, []]
            self.assertEqual((await feed.snapshot())["events"], [])

    async def test_unavailable_blocks_keep_status_and_recover(self):
        feed = RemoteFeed("http://127.0.0.1:8080")
        status = {"isReady": True, "networkId": "example", "shardId": "root", "latestBlockNumber": 10}
        with patch("app.program.rpc_json", side_effect=[status, ValueError("RPC returned HTTP 503"),
                                                       OSError("offline"), status, []]):
            partial = await feed.snapshot()
            self.assertEqual((partial["state"], partial["tip"], partial["counts"]["proposal"]), ("partial", 10, None))
            feed.next_poll = 0
            self.assertEqual((await feed.snapshot())["state"], "offline")
            feed.next_poll = 0
            recovered = await feed.snapshot()
            self.assertEqual((recovered["state"], recovered["counts"]["proposal"]), ("live", 0))

    def test_remote_url_validation(self):
        self.assertEqual(rpc_endpoint("https://rpc.example.org/node/api/").path, "/node/api")
        self.assertEqual(rpc_endpoint("http://rpc.example.org/node/api/").path, "/node/api")
        for invalid in ("https://user:pass@rpc.example.org", "file:///tmp/status"):
            with self.assertRaises(ValueError):
                rpc_endpoint(invalid)
