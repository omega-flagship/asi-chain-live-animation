# Shard Observatory for OmegaHive

In local mode, each star is a node reported by the F1R3node Rust observer. Comets travel
between the peers involved in a block transfer, or from the external submitters
symbol to a node that admits a signed deploy. Select a node to follow its traffic.
Each legend entry filters both the map and the event stream.

| Legend | What the comet shows |
| --- | --- |
| Block proposal · blue | The proposing node sent its new block to a specific peer. |
| Block confirmation · green | The receiving peer validated that block. The same comet turns green on arrival. |
| Block rejection · red | The receiving peer refused the incoming block or recorded a definitive invalid verdict. |
| Deploy submission · white | A node admitted a signed deploy, including a deploy forwarded through its queue. |

The **Finalized** counter tracks chain finality separately from individual peer
confirmations. The local stream groups gossip by block. Expand a block to see
its individual routes and verdicts. The confirmation count uses distinct receiving
peers, including the observer and bootstrap. When the proposer is known, the
denominator includes the other connected nodes and any observed confirming receivers.
Deploy submissions appear as individual rows. A proposal can count in both the blue and green or red legend entries.
A verdict received on a later poll updates the same transfer.

Deploy intake identifies the receiving node and prints a shortened deploy
signature. The external symbol groups observed receipts without identifying senders.
Hover over a block or deploy reference to see its recorded value.

The white legend count covers validator receipts in the last 60 seconds.
**Deploys accepted by queues** sums the intake counters from the connected
validators’ deploy queues. This total rises when a queue accepts a client
submission, even if the validator receives it later. It stays visible through
quiet minutes and page reloads. Each queue’s contribution resets when that
queue restarts. A dash means the total is unavailable.

## Use Chain Wallet networks in OmegaHive

Open **Apps → Shard Observatory** as the local Hive operator. The **Chain
Wallet network** selector starts on **Follow wallet**. It follows the current
swarm’s network assignment, falling back to the wallet default. Pick any saved
network to inspect it in this tab. The picker reads edits on the next poll.
Manage profiles and assignments in **Apps → ASI:chain Wallet**.

The host reads the profile name, chain ID, shard ID and observer through the
network API in `omega-chain-wallet` (0.5.2 or compatible). Opening the
observatory or choosing a profile does not change wallet assignments.
The host’s matching local shard uses full node telemetry. Other saved observers
use RPC summaries. A chain or shard mismatch stops that profile’s feed and
displays the expected and reported identities.

Standalone servers, Docker views and Hive installations without the wallet
network API retain their own connection configuration. In Hive, the profile
picker is available to the same local operator who can view networks in Chain
Wallet.

## Watch a remote ASI:chain

Start the remote view with Docker Compose:

```sh
docker compose up --build -d --wait remote
```

Open [the remote observatory](http://127.0.0.1:18767/). It follows the public
ASI testnet by default and can run alongside the local view. The container
only needs outbound HTTPS. To follow your own F1R3node RPC, set its base URL:

```sh
OBSERVATORY_REMOTE_URL=https://rpc.example.org docker compose up -d --wait remote
```

The RPC must serve `GET /api/status` and `GET /api/blocks/10?view=summary`.
The app reads the network and shard IDs from status. It shows the tip and finalized
height, and draws a blue ring at a block’s signing validator when it observes a new
proposal. The table shows each block’s included deploy count. Remote proposal counts
cover distinct observed block hashes timestamped in the last minute.

Peer confirmations, peer rejections, and external deploy submissions require
node logs. These channels show a dash in RPC mode. To see the full comet view
on a remote single-host Docker shard, start the **local** observatory on that
shard host, then forward its web port from your workstation:

```sh
ssh -N -L 127.0.0.1:18769:127.0.0.1:18765 user@shard-host
```

Open [the forwarded observatory](http://127.0.0.1:18769/). The shard-side
collector reads its own logs through the existing Docker socket proxy.

For a standalone or native OmegaHive installation, set `OBSERVATORY_REMOTE_URL`
in the server or Hive launcher environment before starting it. Loopback HTTP is
also supported for an SSH tunnel reachable from that process. Set
`REMOTE_OBSERVATORY_PORT` to change the remote Compose view’s browser port.

## Run in Docker

On the Linux host running the shard, start the standalone observatory with
Docker Compose:

```sh
docker compose up --build -d --wait
```

Open [the Docker observatory](http://127.0.0.1:18765/). The image includes
chain-tools. Compose uses host networking so the app can reach the observer
and queue ports published on loopback. A socket proxy allows the app to
inspect the local shard containers and read node logs.

The page stays available when the shard is stopped and reconnects when the
observer returns. Container health checks the web server. The page and
`GET /api/view` report shard connectivity separately.

Set `OBSERVATORY_PORT` to change the web port, or `CHAIN_OBSERVER_URL` to
select another loopback observer. For a rootless Docker daemon, set
`DOCKER_SOCKET` to its Unix socket path. Stop the observatory and its proxy
with `docker compose down`.

## Run locally

Use Python 3.12 or later. From this checkout, with the updated sibling
`omega-flagship/chain-tools` checkout available:

```sh
uv venv --python 3.12 .venv
uv pip install --python .venv/bin/python -e ../omega-flagship/chain-tools 'aiohttp>=3.10,<4'
.venv/bin/python serve.py
```

Open [the local observatory](http://127.0.0.1:18764/). Choose another loopback
port with `--port`. This server and the native Hive frame use the same app
and live feed. Only the standalone server needs aiohttp.

## Load in OmegaHive

The app source is in `app/`. It contains the v0.1 program, interface and
pinned UI bundle. The host process reads the observer and local container
logs. The Hive frame receives snapshots through its existing view bridge.

From this checkout, with the normal Hive launch environment already loaded:

```sh
hive=../omega-flagship/omegahive
uv pip install --python "$hive/.venv/bin/python" --no-deps -e ../omega-flagship/chain-tools
"$hive/.venv/bin/python" hive_env.py --hive "$hive" --home YOUR_SHARED_SWARM_ID > shard-observatory.env
. ./shard-observatory.env
```

The helper copies the app into a release directory named for its digest under
`$hive/.runtime/app-releases/shard-observatory/`. It checks the copied code
and UI bundle before printing the plugin path and pin. Edits to the working
copy can then be tested without closing the installed interface.

Save the merged exports in the Hive launcher configuration. Start or
gracefully restart Hive with those settings, then open **Apps → Shard
Observatory**. Omit `--home` to select a swarm in Hive. To upgrade, run the
helper for the new source and restart with its exports. A running Hive reads
pins from its process environment, so changing the launcher file alone takes
effect on the next start.

## Telemetry

The host adapter is `omega_shard_telemetry` in the sibling chain-tools package.
It uses the existing `CHAIN_OBSERVER_URL`, `CHAIN_NETWORK_ID` and
`CHAIN_SHARD_ID` settings, defaulting to `http://127.0.0.1:40453`,
`testnet` and `root`. Use the Docker context for the local shard. The host
account needs permission to read its container logs.

One shared poll serves concurrent viewers. Channel counts cover the most
recent sampled minute. The host returns up to 240 recent events. The table
shows the newest six, or up to fifty when expanded. Comets animate newly
observed activity. Missing logs are shown per node, and observer failures
put the feed offline. No chain transaction is required to view the shard.

Remote RPC regression tests run with `python -m unittest discover -s tests`
from this checkout with chain-tools installed. The local telemetry parser and snapshot regression tests live in
`chain-tools/tests/test_shard_telemetry.py`. Run OmegaHive's native contract
checker from the Hive checkout with `python -m hive.programs_check /path/to/asi-chain-live-animation/app`.
