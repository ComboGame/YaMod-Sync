//! Room relay: owns the room's queue and playhead, and answers clock probes.
//!
//! Protocol 3 moved the queue and the playhead here, so that any peer may
//! command the room without two of them fighting over one timeline. Every
//! mutation arrives as a [`Command`], is applied in one place, and goes back out
//! to everybody — including its sender — as the new truth.
//!
//! The relay still knows nothing about Yandex. It has no token and cannot
//! resolve a track, so a client always hands it ready-made [`TrackRef`]s. That
//! is also why an endless station needs a *feeder*: one peer claims the station
//! and keeps pushing batches in. If that peer leaves, the claim is dropped and
//! the queue simply plays itself out.
//!
//! Protocol 4 added one more thing it brokers but never carries: which peer can
//! serve which cached track over the local network. Only the availability map
//! passes through here — the audio goes straight from peer to peer, so hosting a
//! room from a phone does not mean shovelling every track through it.
//!
//! What restarting the relay costs, now that it holds state: the room's queue
//! and position are lost, and peers reconnect to an empty room. Clock probes and
//! room membership recover on their own, as before.
//!
//! This is a library so a player can host a room inside its own process (see
//! [`bind`]) rather than requiring a separate `ymsync-relay`. That is also what
//! makes offline listening work: a machine with no internet hosts a room on
//! itself, so the queue and the playhead have an authority again and nothing in
//! the client has to change.

#![forbid(unsafe_code)]

use std::collections::{HashMap, HashSet};
use std::net::SocketAddr;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use anyhow::{Context, Result, bail};
use futures_util::{SinkExt, StreamExt};
use tokio::net::{TcpListener, TcpStream, UdpSocket};
use tokio::sync::{Mutex, mpsc, watch};
use tokio::task::JoinHandle;
use tokio_tungstenite::tungstenite::Message;
use tracing::{debug, info, warn};
use ymsync_proto::discovery::{DISCOVERY_PORT, Discovery, MAX_DATAGRAM, MAX_ROOMS_IN_REPLY, RoomBrief};
mod activity;
mod collection;
use ymsync_proto::message::{RoomAction, RoomFeed, Social};
use ymsync_proto::{
    ClientMsg, Command, PROTOCOL_VERSION, PeerShare, PlaybackState, RepeatMode, RoomListing,
    RosterEntry, ServerMsg, TrackRef, secret_eq, unix_ms,
};

/// A client that says nothing at all for this long is assumed dead. Every peer
/// probes the clock every few seconds, so this only trips on one that vanished
/// without closing the socket — a phone leaving Wi-Fi, or an app killed. Keep it
/// short: until it fires, that peer still counts as present and may still hold
/// the station claim.
const IDLE_TIMEOUT: Duration = Duration::from_secs(30);

/// How long a fresh connection has to send its `hello`.
const HELLO_TIMEOUT: Duration = Duration::from_secs(10);

const MAX_ROOM_LEN: usize = 64;

/// Upper bound on a room's queue. «Мне нравится» runs into the thousands, so
/// this is generous; it exists only so one client cannot exhaust the relay's
/// memory now that the relay is what holds the queue.
const MAX_QUEUE: usize = 5_000;

/// Upper bound on how many cached tracks one peer may offer to serve.
///
/// Generous for the same reason as [`MAX_QUEUE`] — a cache built up over months
/// is meant to be shareable in full — but bounded, because the whole list goes
/// back out to the room whenever it changes.
const MAX_SHARED: usize = 10_000;

/// How often the relay looks for a track that has played out.
///
/// One shared ticker rather than a timer per room: a room's deadline changes on
/// every pause, seek and skip, and cancelling-and-respawning a timer each time
/// is a lifecycle bug waiting to happen. The cost is that a track change lands
/// up to this late — well inside the correction threshold, and identical for
/// every peer, since they all take the new anchor from the same snapshot.
const ADVANCE_TICK: Duration = Duration::from_millis(100);

/// The longest a new track waits for every peer to have it loaded. A peer that
/// takes longer — a phone on a bad network, an account that cannot get the
/// track — is left to catch up, rather than holding the whole room in silence.
const READY_TIMEOUT_MS: i64 = 15_000;

/// How far ahead of the release a track's clock starts, so the frame saying
/// «go» reaches every peer before the music is meant to begin.
const START_LEAD_MS: i64 = 300;

/// How long the app's player is silent between one track ending and the next
/// one starting by itself. Measured on Yandex Music 5.123: the media element
/// ends, and the next track's first sample plays about 0.45–0.5 s later. Every
/// player in the room has the same gap, so the next track's clock starts after
/// it rather than every player starting half a second behind the room and
/// spending ten seconds of faster playback catching up.
const NATURAL_GAP_MS: i64 = 450;

/// How long a room waits for its admin to come back before the role passes to
/// whoever has been in the room longest. Long enough for a restart or a lost
/// Wi-Fi; short enough that a room is not left without anybody to run it.
const ADMIN_GRACE_MS: i64 = 10 * 60 * 1000;

/// Most rooms one listing names.
const MAX_LISTED_ROOMS: usize = 100;

/// How long a room with nobody in it keeps its queue.
///
/// Long enough that stepping out and coming back finds the music where you left
/// it, short enough that abandoned rooms cannot pile up in memory for ever.
const EMPTY_ROOM_TTL: Duration = Duration::from_secs(12 * 60 * 60);

type WsStream = tokio_tungstenite::WebSocketStream<TcpStream>;
type WsRead = futures_util::stream::SplitStream<WsStream>;

/// A running relay.
///
/// Dropping it stops listening and drops every connection, so a front end can
/// tie hosting to the lifetime of a single value.
pub struct Server {
    gate: Option<Arc<GuestGate>>,
    local_addr: SocketAddr,
    shutdown: watch::Sender<bool>,
    accept: Option<JoinHandle<()>>,
    ticker: Option<JoinHandle<()>>,
    /// Answers discovery broadcasts. Absent when discovery is off, or when the
    /// well-known UDP port was already taken.
    beacon: Option<JoinHandle<()>>,
}

impl Server {
    pub fn update_access(&self, invitation: Option<String>) {
        if let Some(gate) = &self.gate {
            let mut a = gate.attempts.lock().unwrap();
            if let Some(key) = invitation {
                a.invitation = key;
            } else {
                a.published = Some(std::time::SystemTime::now());
            }
        }
    }

    /// The address actually bound. Worth reading even when the caller named one:
    /// port 0 asks the OS to pick, which is how an embedded relay stays out of
    /// the way of whatever else is already on the machine.
    pub fn local_addr(&self) -> SocketAddr {
        self.local_addr
    }

    /// Whether this relay answers «кто держит комнаты» broadcasts.
    pub fn discoverable(&self) -> bool {
        self.beacon.is_some()
    }

    /// Stops listening and drops every peer, waiting for the tasks to finish.
    pub async fn stop(&mut self) {
        // The connections are told first: one that notices here closes its
        // socket, rather than having it severed underneath it.
        let _ = self.shutdown.send(true);
        for task in [self.accept.take(), self.ticker.take(), self.beacon.take()]
            .into_iter()
            .flatten()
        {
            task.abort();
            let _ = task.await;
        }
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.shutdown.send(true);
        for task in [
            self.accept.as_ref(),
            self.ticker.as_ref(),
            self.beacon.as_ref(),
        ]
        .into_iter()
        .flatten()
        {
            task.abort();
        }
    }
}

/// Binds a relay and serves it in the background.
///
/// `bind_addr` is the usual `host:port`; port 0 asks the OS for a free one,
/// which [`Server::local_addr`] then reports.
///
/// Answers discovery broadcasts as well — see [`bind_with`] to turn that off.
pub async fn bind(bind_addr: &str, token: impl Into<String>) -> Result<Server> {
    bind_with(bind_addr, token, true).await
}

/// [`bind`], with a say over discovery.
///
/// Turning it off leaves the room reachable for anyone told its address by hand,
/// and invisible to `ymsync rooms`.
pub async fn bind_with(
    bind_addr: &str,
    token: impl Into<String>,
    discoverable: bool,
) -> Result<Server> {
    bind_opts(
        bind_addr,
        token,
        Options {
            discoverable,
            ..Options::default()
        },
    )
    .await
}

/// What a relay does besides holding rooms.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Options {
    /// Answer «кто держит комнаты» broadcasts.
    pub discoverable: bool,
    /// Broker the local-network sharing map.
    ///
    /// Off for a relay on the internet. There the address a peer's connection
    /// arrives from is its router's, or the reverse proxy's, and a file server
    /// behind either cannot be reached by the rest of the room — so every
    /// announced track would only cost the others a connect timeout before they
    /// go to Yandex anyway. With this off, announcements are accepted and
    /// dropped, and the map every peer sees stays empty.
    pub lan_share: bool,
}

impl Default for Options {
    fn default() -> Self {
        Self {
            discoverable: true,
            lan_share: true,
        }
    }
}

/// [`bind`], with every [`Options`] spelled out.
pub async fn bind_opts(
    bind_addr: &str,
    token: impl Into<String>,
    options: Options,
) -> Result<Server> {
    bind_relay(bind_addr, token.into(), options, None, None).await
}

/// Internet guests never receive the host token or a LAN sharing capability.
pub struct GuestGate {
    directory: Option<String>,
    password: String,
    limit: usize,
    locked: bool,
    attempts: std::sync::Mutex<Attempts>,
}

struct Attempts {
    invitation: String,
    started: std::time::Instant,
    failures: usize,
    published: Option<std::time::SystemTime>,
}

impl GuestGate {
    pub fn new(invitation: String, directory: Option<String>, password: String, limit: usize, locked: bool) -> Self {
        Self {
            directory, password, limit: limit.clamp(2, 20), locked,
            attempts: std::sync::Mutex::new(Attempts {
                invitation, started: std::time::Instant::now(), failures: 0, published: None,
            }),
        }
    }

    fn accepts(&self, given: &str) -> bool {
        let mut a = self.attempts.lock().unwrap();
        if a.started.elapsed() >= Duration::from_secs(60) {
            a.started = std::time::Instant::now();
            a.failures = 0;
        }
        if a.failures >= 10 { return false; }
        let (key, password) = given.split_once(':').unwrap_or((given, ""));
        let valid = key.len() == 32 && password.len() <= 256
            && (secret_eq(&a.invitation, key) || a.published.is_some_and(|t| t.elapsed().is_ok_and(|d| d < Duration::from_secs(80)))
                && self.directory.as_deref().is_some_and(|id| secret_eq(id, key)))
            && secret_eq(&self.password, password);
        if !valid { a.failures += 1; }
        valid
    }
}

pub async fn bind_tunnel(room: &str, host: &str, gate: GuestGate) -> Result<Server> {
    bind_relay(
        "127.0.0.1:0", host.to_owned(),
        Options { discoverable: false, lan_share: false },
        Some(room.to_owned()), Some(Arc::new(gate)),
    ).await
}

/// A short-lived, single-room relay for a local tunnel connector.
pub async fn bind_private(room: &str, token: &str) -> Result<Server> {
    bind_relay(
        "127.0.0.1:0",
        token.to_owned(),
        Options {
            discoverable: false,
            lan_share: false,
        },
        Some(room.to_owned()), None,
    )
    .await
}

async fn bind_relay(
    bind_addr: &str,
    token: String,
    options: Options,
    only_room: Option<String>,
    gate: Option<Arc<GuestGate>>,
) -> Result<Server> {
    let Options {
        discoverable,
        lan_share,
    } = options;
    if token.trim().is_empty() {
        bail!(
            "не задан токен комнаты: без общего секрета релей не поднимается, \
             иначе в комнату войдёт кто угодно из сети"
        );
    }

    let listener = TcpListener::bind(bind_addr)
        .await
        .with_context(|| format!("cannot listen on {bind_addr}"))?;
    let local_addr = listener
        .local_addr()
        .context("reading the relay's own address")?;
    info!(bind = %local_addr, protocol = PROTOCOL_VERSION, lan_share, "relay listening");

    let (shutdown, shutdown_rx) = watch::channel(false);
    let rooms: Rooms = Arc::new(Mutex::new(HashMap::new()));

    let beacon = if discoverable {
        start_beacon(local_addr, Arc::clone(&rooms), shutdown_rx.clone()).await
    } else {
        None
    };

    let ticker = tokio::spawn(advance_ended_tracks(
        Arc::clone(&rooms),
        shutdown_rx.clone(),
    ));
    let policy = Arc::new(Policy {
        token,
        lan_share,
        only_room,
        gate: gate.clone(),
    });
    let accept = tokio::spawn(accept_loop(listener, policy, rooms, shutdown_rx));

    Ok(Server {
        gate,
        local_addr,
        shutdown,
        accept: Some(accept),
        ticker: Some(ticker),
        beacon,
    })
}

/// Brings up the discovery responder, or explains why it stayed down.
///
/// Never fatal. A relay that cannot be found is still a relay, and the two ways
/// this fails are both ordinary: the well-known UDP port already belongs to
/// another relay on this machine, or the room is bound to loopback and there is
/// nobody out there to answer.
async fn start_beacon(
    local_addr: SocketAddr,
    rooms: Rooms,
    shutdown: watch::Receiver<bool>,
) -> Option<JoinHandle<()>> {
    if local_addr.ip().is_loopback() {
        info!(
            "комната привязана к loopback — обнаружение выключено: снаружи к ней \
             всё равно не подключиться"
        );
        return None;
    }

    match UdpSocket::bind(("0.0.0.0", DISCOVERY_PORT)).await {
        Ok(socket) => {
            info!(port = DISCOVERY_PORT, "answering discovery broadcasts");
            Some(tokio::spawn(answer_discovery(
                socket,
                local_addr.port(),
                instance_id(),
                rooms,
                shutdown,
            )))
        }
        Err(err) => {
            warn!(
                port = DISCOVERY_PORT,
                "обнаружение выключено, порт занят (обычно — другим релеем на этой \
                 машине): {err}"
            );
            None
        }
    }
}

/// Identifies this relay process in its discovery answers.
///
/// Built from the process id and the moment of asking rather than from a random
/// generator, which would mean a dependency for something that only has to be
/// unlikely to collide on one local network. Two relays on one machine differ by
/// pid; two on different machines differ by start time.
fn instance_id() -> u64 {
    ((std::process::id() as u64) << 32) ^ (unix_ms() as u64 & 0xffff_ffff)
}

/// Tells anyone who asks which rooms this relay holds.
///
/// The answer carries names and listener counts and nothing else — see
/// [`ymsync_proto::discovery`] for what that deliberately leaves out.
async fn answer_discovery(
    socket: UdpSocket,
    tcp_port: u16,
    id: u64,
    rooms: Rooms,
    mut shutdown: watch::Receiver<bool>,
) {
    let mut buffer = vec![0u8; MAX_DATAGRAM];
    loop {
        let (len, from) = tokio::select! {
            received = socket.recv_from(&mut buffer) => match received {
                Ok(pair) => pair,
                // A datagram nobody was listening for can fail the *next* recv on
                // Windows (ICMP port unreachable surfaces as an error on the
                // socket). Carrying on is right: the socket is still usable.
                Err(err) => {
                    debug!(%err, "discovery socket hiccup");
                    continue;
                }
            },
            _ = shutdown.changed() => return,
        };

        match serde_json::from_slice::<Discovery>(&buffer[..len]) {
            Ok(Discovery::Query { protocol }) => {
                debug!(%from, protocol, "discovery query");
                let list = room_list(&rooms).await;
                let named = list.len();
                let reply = encode_discovery(&Discovery::Rooms {
                    protocol: PROTOCOL_VERSION,
                    id,
                    port: tcp_port,
                    rooms: list,
                });
                match socket.send_to(&reply, from).await {
                    Ok(sent) => debug!(%from, rooms = named, bytes = sent, "answered discovery"),
                    Err(err) => debug!(%from, %err, "cannot answer discovery"),
                }
            }
            // Our own answer, seen because a client on this machine broadcast the
            // question; or somebody else's traffic on the same port.
            Ok(Discovery::Rooms { .. }) => {}
            Err(err) => debug!(%from, %err, "undecodable discovery datagram"),
        }
    }
}

/// The rooms this relay is willing to name, sorted so that two consecutive
/// answers to the same question look identical.
async fn room_list(rooms: &Rooms) -> Vec<RoomBrief> {
    let guard = rooms.lock().await;
    let mut list: Vec<RoomBrief> = guard
        .iter()
        .map(|(name, room)| RoomBrief {
            name: name.clone(),
            listeners: room.peers.len(),
        })
        .collect();
    list.sort_by(|a, b| a.name.cmp(&b.name));
    list.truncate(MAX_ROOMS_IN_REPLY);
    list
}

/// Every room, for a client that knows the password: occupied rooms first, the
/// busiest at the top.
async fn listings(rooms: &Rooms) -> Vec<RoomListing> {
    let guard = rooms.lock().await;
    let mut list: Vec<RoomListing> = guard.iter().map(|(name, room)| room.listing(name)).collect();
    list.sort_by(|a, b| b.listeners.len().cmp(&a.listeners.len()).then_with(|| a.name.cmp(&b.name)));
    list.truncate(MAX_LISTED_ROOMS);
    list
}

fn encode_discovery(msg: &Discovery) -> Vec<u8> {
    serde_json::to_vec(msg).unwrap_or_else(|_| b"{}".to_vec())
}

/// What every connection is held to: the room secret, and whether the sharing
/// map is brokered at all.
struct Policy {
    gate: Option<Arc<GuestGate>>,
    only_room: Option<String>,
    token: String,
    lan_share: bool,
}

async fn accept_loop(
    listener: TcpListener,
    policy: Arc<Policy>,
    rooms: Rooms,
    shutdown: watch::Receiver<bool>,
) {
    let next_id = AtomicU64::new(1);
    loop {
        let (stream, addr) = match listener.accept().await {
            Ok(pair) => pair,
            Err(err) => {
                warn!(%err, "accept failed");
                continue;
            }
        };
        let id = next_id.fetch_add(1, Ordering::Relaxed);
        let rooms = Arc::clone(&rooms);
        let policy = Arc::clone(&policy);
        let mut shutdown = shutdown.clone();
        tokio::spawn(async move {
            // A connection would outlive the accept loop, so each one watches
            // for the shutdown itself.
            let served = tokio::select! {
                result = serve(stream, addr, id, rooms, policy) => result,
                _ = shutdown.changed() => Ok(()),
            };
            if let Err(err) = served {
                debug!(peer = id, %addr, %err, "connection closed");
            }
        });
    }
}

struct Peer {
    tx: mpsc::UnboundedSender<Message>,
    /// What this peer offers to serve the others over the local network.
    ///
    /// The `peer` field inside repeats the map key, which costs a few bytes and
    /// makes rebroadcasting the room's map a plain `collect`.
    share: Option<PeerShare>,
    /// The listener's chosen name, as the room's list shows it.
    name: String,
}

/// Longest name kept, in characters. A name is a label in a list, not a message.
const MAX_NAME_CHARS: usize = 32;

/// A name as the room will show it: trimmed, without control characters, and
/// cut to [`MAX_NAME_CHARS`].
fn clean_name(name: &str) -> String {
    name.trim()
        .chars()
        .filter(|c| !c.is_control())
        .take(MAX_NAME_CHARS)
        .collect()
}

/// What a mutation touched, so we send only the frames that changed. The queue
/// is the expensive one: a thousand tracks must not go out on every pause.
#[derive(Default, Debug, Clone, Copy, PartialEq, Eq)]
struct Changed {
    state: bool,
    queue: bool,
    /// Who feeds the wave or who is admin moved, which the room's list shows.
    roster: bool,
}

impl Changed {
    const NOTHING: Self = Self {
        state: false,
        queue: false,
        roster: false,
    };
    const STATE: Self = Self {
        state: true,
        queue: false,
        roster: false,
    };
    const BOTH: Self = Self {
        state: true,
        queue: true,
        roster: false,
    };
    const ROSTER: Self = Self {
        state: false,
        queue: false,
        roster: true,
    };
    /// The wave changed hands: the state carries it, the list shows who.
    const STATION: Self = Self {
        state: true,
        queue: false,
        roster: true,
    };
}

/// What the room knows about a listener beyond their connection.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
struct Member {
    name: String,
    last_chat: Option<i64>,
    social: ymsync_proto::message::Social,
    /// The installation's id; empty from clients that do not send one, which
    /// can therefore never be admin.
    client_id: String,
    plus: Option<bool>,
}

/// The room's authoritative playback state.
///
/// `position_ms` together with `at_server_ms` is an *anchor*, not a running
/// clock: while `playing`, the playhead advances from it by itself, so the relay
/// only speaks when something actually changes.
#[derive(Default)]
struct RoomState {
    feed: RoomFeed,
    listening: collection::Listening,
    activity_id: u64,
    wave_generation: u64,
    // Parallel to queue, including duplicate track ids.
    authors: Vec<String>,
    round: u64,
    seq: u64,
    queue: Vec<TrackRef>,
    queue_revision: u64,
    index: usize,
    position_ms: u64,
    playing: bool,
    at_server_ms: i64,
    /// The station being fed into this queue, and the peer feeding it. Only that
    /// peer can resolve more tracks, since the relay holds no credentials.
    ///
    /// The owner is optional because the station outlives it: when the feeder
    /// leaves, the room still follows the wave and simply has nobody topping it
    /// up, which is what [`PlaybackState::station_unfed`] tells everyone.
    station: Option<(String, Option<u64>)>,
    repeat: RepeatMode,
    shuffle: bool,
    /// For shuffling. A plain xorshift: the order only has to look random to a
    /// listener, and a dependency for that would be out of all proportion.
    rng: u64,
    /// Peers that report when a track is loaded, and so can be waited for.
    /// Older clients are not in it: waiting for them would always time out.
    reporting: HashSet<u64>,
    /// A new track held at its start until the peers in it have it loaded.
    barrier: Option<Barrier>,
    /// The id the next barrier gets; never reused, so a late `Ready` for an
    /// earlier track cannot release a later one.
    next_barrier: u64,
    /// Who is connected, as far as commands need to know.
    members: HashMap<u64, Member>,
    /// The installation that runs the room: whoever opened it, or whom the role
    /// was passed to. Kept by client id rather than connection, so the admin is
    /// still the admin after reconnecting.
    admin: Option<String>,
    /// When the admin's last connection went, in relay time; see
    /// [`ADMIN_GRACE_MS`].
    admin_away_since: Option<i64>,
}

/// A track held at 0:00 until everybody can play it.
struct Barrier {
    id: u64,
    /// Who has yet to say the track is loaded.
    pending: HashSet<u64>,
    /// When the room starts regardless; see [`READY_TIMEOUT_MS`].
    deadline_ms: i64,
}

impl RoomState {
    /// A listener arrived. The first installation that can be told apart from
    /// the others becomes the admin; the admin coming back stops the clock that
    /// would pass the role on. Answers whether who is admin changed.
    fn member_joined(&mut self, peer: u64, client_id: String, plus: Option<bool>) -> bool {
        let mut changed = false;
        if !client_id.is_empty() {
            match &self.admin {
                None => {
                    self.admin = Some(client_id.clone());
                    changed = true;
                }
                Some(admin) if *admin == client_id => self.admin_away_since = None,
                Some(_) => {}
            }
        }
        self.members.insert(peer, Member { client_id, plus, ..Default::default() });
        changed
    }

    /// A listener's connection went. The admin keeps the role for a while, so a
    /// reconnect does not cost it.
    fn member_left(&mut self, peer: u64, now: i64) {
        self.members.remove(&peer);
        for pick in &mut self.feed.suggestions {
            pick.votes.retain(|p| *p != peer);
        }
        self.rank();
        if self.admin.is_some() && self.admin_peer().is_none() {
            self.admin_away_since.get_or_insert(now);
        }
    }

    fn is_admin(&self, peer: u64) -> bool {
        self.members.get(&peer).is_some_and(|member| {
            !member.client_id.is_empty() && self.admin.as_ref() == Some(&member.client_id)
        })
    }

    /// The admin's connection, if the admin is here.
    fn admin_peer(&self) -> Option<u64> {
        self.members
            .keys()
            .copied()
            .filter(|peer| self.is_admin(*peer))
            .min()
    }

    /// Passes the role on when the admin has been away for too long: to whoever
    /// has been here longest of those whose client can be told apart. Answers
    /// whether it did.
    fn expire_admin(&mut self, now: i64) -> bool {
        let Some(since) = self.admin_away_since else {
            return false;
        };
        let grace = if self.feed.locked { 60_000 } else { ADMIN_GRACE_MS };
        if now - since < grace {
            return false;
        }
        let Some(heir) = self
            .members
            .iter()
            .filter(|(_, member)| !member.client_id.is_empty())
            .min_by_key(|(peer, _)| **peer)
            .map(|(_, member)| member.client_id.clone())
        else {
            return false;
        };
        self.admin = Some(heir);
        self.admin_away_since = None;
        true
    }

    /// The listener feeding the wave, if somebody does.
    fn feeder(&self) -> Option<u64> {
        self.station.as_ref().and_then(|(_, owner)| *owner)
    }

    /// A number in `0..bound`, for picking shuffled positions.
    fn random_below(&mut self, bound: usize) -> usize {
        if bound <= 1 {
            return 0;
        }
        if self.rng == 0 {
            // Seeded on first use from the clock; never zero, which xorshift
            // would never leave.
            self.rng = (ymsync_proto::unix_ms() as u64) | 1;
        }
        let mut x = self.rng;
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        self.rng = x;
        (x % bound as u64) as usize
    }

    /// Puts the tracks after the current one in random order. What is playing
    /// stays where it is: shuffling must never interrupt it.
    fn shuffle_upcoming(&mut self) {
        let start = (self.index + 1).min(self.queue.len());
        // Fisher–Yates over the upcoming part only.
        for i in (start + 1..self.queue.len()).rev() {
            let j = start + self.random_below(i - start + 1);
            self.queue.swap(i, j);
            self.authors.swap(i, j);
        }
    }

    fn snapshot(&self) -> PlaybackState {
        PlaybackState {
            seq: self.seq,
            track: self.queue.get(self.index).cloned(),
            index: self.index,
            queue_revision: self.queue_revision,
            position_ms: self.position_ms,
            playing: self.playing,
            at_server_ms: self.at_server_ms,
            station: self.station.as_ref().map(|(id, _)| id.clone()),
            round: self.round,
            station_unfed: matches!(&self.station, Some((_, None))),
            repeat: self.repeat,
            shuffle: self.shuffle,
            waiting: self.barrier.as_ref().map(|barrier| barrier.id),
        }
    }

    fn current_duration_ms(&self) -> Option<u64> {
        self.queue.get(self.index).map(|track| track.duration_ms)
    }

    /// Where the playhead stands at `now`, in relay time.
    fn derived_position_ms(&self, now: i64) -> u64 {
        if self.playing {
            self.position_ms + (now - self.at_server_ms).max(0) as u64
        } else {
            self.position_ms
        }
    }

    /// Whether the queue has run itself out: stopped, on a track that has played
    /// to its end. A batch arriving from a station has to pick this up, or the
    /// wave would land in silence and stay there.
    fn played_out(&self) -> bool {
        !self.playing
            && self
                .current_duration_ms()
                .is_some_and(|duration| self.position_ms >= duration)
    }

    fn new_round(&mut self) {
        self.round += 1;
        for member in self.members.values_mut() {
            member.social.vote = false;
            member.social.liked = false;
            member.social.reaction = None;
        }
    }

    fn next_picker(&self, after: u64) -> Option<u64> {
        self.members.iter()
            .filter(|(peer, m)| **peer != after && m.social.mix)
            .map(|(&peer, _)| peer)
            .min_by_key(|peer| (*peer < after, *peer))
    }

    fn clear_mix(&mut self) {
        self.wave_generation += 1;
        for member in self.members.values_mut() {
            member.social.mix = false;
        }
    }

    /// Puts the room on a track's start. With peers that report readiness the
    /// track waits for them — starting the clock straight away made a peer that
    /// was still downloading come in four seconds late, and the room with it.
    fn start_at(&mut self, index: usize, now: i64) {
        self.new_round();
        self.remember_track(index);
        self.index = index;
        self.position_ms = 0;
        self.at_server_ms = now;
        if self.reporting.is_empty() {
            self.barrier = None;
            self.playing = true;
            return;
        }
        self.next_barrier += 1;
        self.barrier = Some(Barrier {
            id: self.next_barrier,
            pending: self.reporting.clone(),
            deadline_ms: now + READY_TIMEOUT_MS,
        });
        self.playing = false;
    }

    /// Puts the room on a track's start the moment the previous one ended, with
    /// no wait.
    ///
    /// For a track change nobody asked for. Every player was on the previous
    /// track, in step, and the app's own player moves on to the next one by
    /// itself as that one ends — so everybody already plays it, from the same
    /// moment. Holding it for «ready» here only let the players run ahead of a
    /// room that had stopped its clock, which was the two seconds of drift and
    /// the jump back heard after every natural track change. A peer that does
    /// have to load the track comes in a little late and is pulled into place,
    /// the way any latecomer is.
    fn continue_at(&mut self, index: usize, starts_at: i64) {
        self.new_round();
        self.remember_track(index);
        self.index = index;
        self.position_ms = 0;
        self.at_server_ms = starts_at;
        self.barrier = None;
        self.playing = true;
    }

    /// Starts the held track. The clock begins a moment ahead of `now`, so the
    /// frame saying so is everywhere before the first note.
    fn release(&mut self, now: i64) {
        self.barrier = None;
        self.playing = true;
        self.at_server_ms = now + START_LEAD_MS;
        self.seq += 1;
    }

    /// A peer has the held track loaded. Answers whether that started it.
    fn ready(&mut self, peer: u64, barrier: u64, now: i64) -> bool {
        let Some(waiting) = self.barrier.as_mut() else {
            return false;
        };
        if waiting.id != barrier {
            return false;
        }
        waiting.pending.remove(&peer);
        if waiting.pending.is_empty() {
            self.release(now);
            return true;
        }
        false
    }

    /// Starts the held track if it has waited long enough.
    fn expire_barrier(&mut self, now: i64) -> bool {
        if self.barrier.as_ref().is_some_and(|barrier| now >= barrier.deadline_ms) {
            self.release(now);
            return true;
        }
        false
    }

    /// A peer that reports readiness joined.
    fn reporter_joined(&mut self, peer: u64) {
        self.reporting.insert(peer);
    }

    /// A peer left; nobody waits for it any more. Answers whether that started
    /// the held track.
    fn peer_left(&mut self, peer: u64, now: i64) -> bool {
        self.reporting.remove(&peer);
        let Some(waiting) = self.barrier.as_mut() else {
            return false;
        };
        if waiting.pending.remove(&peer) && waiting.pending.is_empty() {
            self.release(now);
            return true;
        }
        false
    }

    /// Advances when the current track has played to its end. Returns whether
    /// anything changed. Called from the shared ticker.
    ///
    /// The end is taken from Yandex's `duration_ms` rather than from any peer's
    /// decoder: it is the one figure all peers already agree on. Where the
    /// metadata is a little short, the tail is clipped instead of the room
    /// drifting apart, which is the better of the two failures.
    fn advance_if_ended(&mut self, now: i64) -> bool {
        if !self.playing {
            return false;
        }
        let Some(duration) = self.current_duration_ms() else {
            return false;
        };
        if self.derived_position_ms(now) < duration {
            return false;
        }
        // When the track actually ended, not when this tick noticed: the next one
        // started then on every player, and the ticker is up to a tick late.
        let ended_at = (self.at_server_ms + duration.saturating_sub(self.position_ms) as i64).min(now);
        let starts_at = ended_at + NATURAL_GAP_MS;

        if self.repeat == RepeatMode::One {
            // The same track from the top, until somebody skips it.
            self.continue_at(self.index, starts_at);
        } else if self.promote_winner() || self.index + 1 < self.queue.len() {
            self.continue_at(self.index + 1, starts_at);
        } else if self.repeat == RepeatMode::All && !self.queue.is_empty() {
            // Round again, in the same order — shuffled or not. Reshuffling here
            // would change the queue from the ticker, which only ever speaks the
            // playhead; turning shuffle off and on gives a new order.
            self.continue_at(0, starts_at);
        } else {
            // Stop on the last track rather than past it, so a station's next
            // batch has somewhere to take over from.
            self.playing = false;
            self.position_ms = duration;
            self.at_server_ms = now;
        }
        self.seq += 1;
        true
    }

    /// Applies one peer's command. `Err` carries an error code for that peer;
    /// the room is left untouched in that case.
    fn apply(&mut self, command: Command, from: u64, now: i64) -> Result<Changed, &'static str> {
        self.measure_listening(now);
        let stopped_clock = self.playing && self.members.len() >= 2 && matches!(command, Command::Pause);
        let round = self.round;
        let mut changed = self.apply_command(command, from, now)?;
        changed.roster |= stopped_clock || (self.round != round && !self.members.is_empty());
        Ok(changed)
    }

    fn apply_command(&mut self, command: Command, from: u64, now: i64) -> Result<Changed, &'static str> {
        // A wave fed by a peer who is still here belongs to them: its queue and
        // its mode are what their account picks for the room. Others keep
        // pause, seek and skip, but cannot replace or reshape the queue. A
        // wave whose feeder left is free, as it always was.
        let reshapes_queue = matches!(
            command,
            Command::SetQueue { .. }
                | Command::Enqueue { .. }
                | Command::PlayNext { .. }
                | Command::PlayIndex { .. }
                | Command::SetShuffle { .. }
        );
        // Claiming the wave itself is refused further down, as `station_taken`.
        // The admin is held to neither: running the room is the point of it.
        let admin = self.is_admin(from);
        if self.feed.locked && !admin && !matches!(command,
            Command::React { .. } | Command::Room { .. }
            | Command::WavePick { .. } | Command::JoinMix { join: false }
        ) && !(self.feeder() == Some(from) && matches!(command,
            Command::SetStation { .. } | Command::Enqueue { .. }
        )) {
            return Err("locked");
        }
        let author = self.sender_name(from);
        if reshapes_queue
            && !admin
            && self
                .station
                .as_ref()
                .is_some_and(|(_, owner)| owner.is_some_and(|owner| owner != from))
        {
            return Err("station_owned");
        }
        let changed = match command {
            Command::Room { action } => self.room_action(action, from, now)?,
            Command::React { round, reaction } => {
                if round != self.round || self.queue.is_empty() {
                    return Ok(Changed::NOTHING);
                }
                let member = self.members.get_mut(&from).ok_or("no_such_peer")?;
                if member.social.reaction == reaction {
                    return Ok(Changed::NOTHING);
                }
                member.social.reaction = reaction;
                Changed::ROSTER
            }
            Command::VoteSkip { round, vote } => {
                if round != self.round || self.queue.is_empty() {
                    return Ok(Changed::NOTHING);
                }
                let member = self.members.get_mut(&from).ok_or("no_such_peer")?;
                if member.social.vote == vote {
                    return Ok(Changed::NOTHING);
                }
                member.social.vote = vote;
                if vote && self.members.values().filter(|m| m.social.vote).count() > self.members.len() / 2 {
                    let result = self.apply(Command::Next, from, now);
                    if result.is_err() {
                        self.members.get_mut(&from).unwrap().social.vote = false;
                    }
                    return result;
                }
                Changed::ROSTER
            }
            Command::JoinMix { join } => {
                let feeder = self.feeder().ok_or("no_station")?;
                let member = self.members.get_mut(&from).ok_or("no_such_peer")?;
                if join && member.plus == Some(false) {
                    return Err("no_plus");
                }
                if member.social.mix == join {
                    return Ok(Changed::NOTHING);
                }
                member.social.mix = join;
                if !join && from == feeder && let Some(next) = self.next_picker(from) {
                    self.station.as_mut().unwrap().1 = Some(next);
                    return Ok(self.bump(Changed::STATION));
                }
                Changed::ROSTER
            }
            Command::WavePick { track } => {
                if self.feeder() != Some(from) || !self.members.get(&from).is_some_and(|m| m.social.mix) {
                    return Err("station_owned");
                }
                if self.index + 1 < self.queue.len() {
                    return Ok(Changed::NOTHING);
                }
                let mut changed = self.apply(Command::Enqueue { tracks: vec![track] }, from, now)?;
                if let Some(next) = self.next_picker(from) {
                    self.station.as_mut().unwrap().1 = Some(next);
                    changed.roster = true;
                }
                return Ok(changed);
            }
            Command::AdoptWave { track, position_ms, id } => {
                if !admin {
                    return Err("not_admin");
                }
                if self.members.get(&from).is_some_and(|m| m.plus == Some(false)) {
                    return Err("needs_plus");
                }
                if self.queue_revision != 0 || !self.queue.is_empty() || self.station.is_some() {
                    return Err("room_started");
                }
                if position_ms >= track.duration_ms || track.track_id.is_empty() || id.is_empty() {
                    return Err("invalid_track");
                }
                // The host is already playing. Publish one running playhead,
                // never a track at zero followed by a separate seek.
                self.authors = vec![author];
                self.queue = vec![track];
                self.queue_revision += 1;
                self.station = Some((id, Some(from)));
                self.continue_at(0, now);
                self.position_ms = position_ms;
                Changed { roster: true, ..Changed::BOTH }
            }
            Command::SetQueue { tracks, start } => {
                if tracks.is_empty() {
                    return Err("empty_queue");
                }
                if tracks.len() > MAX_QUEUE {
                    return Err("queue_too_long");
                }
                // An explicit queue ends whatever station was feeding this room:
                // the peer asking for these tracks means these tracks.
                self.station = None;
                self.clear_mix();
                self.authors = vec![author; tracks.len()];
                self.queue = tracks;
                self.queue_revision += 1;
                self.start_at(start.min(self.queue.len() - 1), now);
                Changed::BOTH
            }
            Command::Enqueue { tracks } => {
                if tracks.is_empty() {
                    return Err("empty_queue");
                }
                if self.queue.len() + tracks.len() > MAX_QUEUE {
                    return Err("queue_too_long");
                }
                let take_over = self.queue.is_empty() || self.played_out();
                let start = self.queue.len();
                if self.shuffle && !take_over {
                    // A shuffled room scatters new tracks among the upcoming ones
                    // instead of lining them up at the end.
                    for track in tracks {
                        let first = (self.index + 1).min(self.queue.len());
                        let at = first + self.random_below(self.queue.len() - first + 1);
                        self.authors.insert(at, author.clone());
                        self.queue.insert(at, track);
                    }
                } else {
                    self.authors.extend(std::iter::repeat_n(author, tracks.len()));
                    self.queue.extend(tracks);
                }
                self.queue_revision += 1;
                if take_over {
                    self.start_at(start, now);
                }
                Changed::BOTH
            }
            Command::PlayNext { tracks } => {
                if tracks.is_empty() {
                    return Err("empty_queue");
                }
                if self.queue.len() + tracks.len() > MAX_QUEUE {
                    return Err("queue_too_long");
                }
                // Nothing playing or the queue played out: «next» is simply «now».
                let take_over = self.queue.is_empty() || self.played_out();
                let at = if take_over {
                    self.queue.len()
                } else {
                    (self.index + 1).min(self.queue.len())
                };
                let count = tracks.len();
                self.authors.splice(at..at, std::iter::repeat_n(author, count));
                self.queue.splice(at..at, tracks);
                self.queue_revision += 1;
                if take_over {
                    self.start_at(at, now);
                }
                debug_assert!(at + count <= self.queue.len());
                Changed::BOTH
            }
            Command::SetRepeat { mode } => {
                if self.repeat == mode {
                    return Ok(Changed::NOTHING);
                }
                self.repeat = mode;
                Changed::STATE
            }
            Command::SetShuffle { on } => {
                if self.shuffle == on {
                    return Ok(Changed::NOTHING);
                }
                self.shuffle = on;
                if on {
                    self.shuffle_upcoming();
                    self.queue_revision += 1;
                    Changed::BOTH
                } else {
                    // Turning it off keeps the order as it now stands: tracks are
                    // not yanked back into place under the listener.
                    Changed::STATE
                }
            }
            Command::PlayIndex { index } => {
                if index >= self.queue.len() {
                    return Err("no_such_index");
                }
                self.start_at(index, now);
                Changed::STATE
            }
            Command::Next => {
                if self.promote_winner() {
                    let next = (self.index + 1).min(self.queue.len() - 1);
                    self.start_at(next, now);
                    return Ok(self.bump(Changed { queue: true, ..Changed::STATION }));
                }
                if self.queue.is_empty() {
                    return Err("empty_queue");
                }
                if self.index + 1 >= self.queue.len() {
                    // With repeat on, «next» after the last track is the first.
                    if self.repeat == RepeatMode::All {
                        self.start_at(0, now);
                        return Ok(self.bump(Changed::STATE));
                    }
                    return Err("end_of_queue");
                }
                self.start_at(self.index + 1, now);
                Changed::STATE
            }
            Command::Prev => {
                if self.queue.is_empty() {
                    return Err("empty_queue");
                }
                // At the top of the queue this restarts the track, which is what
                // every music player does.
                self.start_at(self.index.saturating_sub(1), now);
                Changed::STATE
            }
            Command::Pause => {
                // Pausing a track that is waiting to start keeps it at its start,
                // paused, instead of letting it begin once everyone is ready.
                if self.barrier.take().is_some() {
                    self.at_server_ms = now;
                    return Ok(self.bump(Changed::STATE));
                }
                if !self.playing {
                    return Ok(Changed::NOTHING);
                }
                self.position_ms = self.derived_position_ms(now);
                self.playing = false;
                self.at_server_ms = now;
                Changed::STATE
            }
            Command::Resume => {
                // Already about to play: it starts when everyone is ready.
                if self.playing || self.barrier.is_some() {
                    return Ok(Changed::NOTHING);
                }
                if self.queue.is_empty() {
                    return Err("empty_queue");
                }
                self.playing = true;
                self.at_server_ms = now;
                Changed::STATE
            }
            Command::Seek { position_ms } => {
                let Some(duration) = self.current_duration_ms() else {
                    return Err("empty_queue");
                };
                self.position_ms = position_ms.min(duration);
                self.at_server_ms = now;
                Changed::STATE
            }
            Command::SetStation { id } => match id {
                Some(id) => {
                    // Feeding means resolving tracks on one's own account, which
                    // takes Плюс. A client that did not say is given the benefit
                    // of the doubt.
                    if self.members.get(&from).is_some_and(|m| m.plus == Some(false)) {
                        return Err("needs_plus");
                    }
                    // A station nobody feeds is free for the taking: that is how
                    // a wave survives the peer that started it. Only a *live*
                    // feeder makes the claim somebody else's — except to the
                    // admin, who may start a wave of their own over it.
                    if !admin
                        && self
                            .station
                            .as_ref()
                            .is_some_and(|(_, owner)| owner.is_some_and(|owner| owner != from))
                    {
                        return Err("station_taken");
                    }
                    self.station = Some((id, Some(from)));
                    Changed::STATION
                }
                None => {
                    // Only the feeder may switch the wave off, and the admin. A
                    // peer that never fed it saying "off" is a stale echo, not a
                    // decision.
                    let feeds = self
                        .station
                        .as_ref()
                        .is_some_and(|(_, owner)| *owner == Some(from));
                    if self.station.is_none() || !(feeds || admin) {
                        return Ok(Changed::NOTHING);
                    }
                    self.station = None;
                    self.clear_mix();
                    Changed::STATION
                }
            },
            Command::HandStation { to } => {
                let Some((_, owner)) = self.station.as_ref() else {
                    return Err("no_station");
                };
                if !(admin || *owner == Some(from)) {
                    return Err("not_admin");
                }
                let Some(member) = self.members.get(&to) else {
                    return Err("no_such_peer");
                };
                if member.plus == Some(false) {
                    return Err("no_plus");
                }
                if *owner == Some(to) {
                    return Ok(Changed::NOTHING);
                }
                if let Some((_, owner)) = self.station.as_mut() {
                    *owner = Some(to);
                }
                Changed::STATION
            }
            Command::SetAdmin { peer } => {
                if !admin {
                    return Err("not_admin");
                }
                let Some(member) = self.members.get(&peer) else {
                    return Err("no_such_peer");
                };
                if member.client_id.is_empty() {
                    return Err("old_client");
                }
                if self.is_admin(peer) {
                    return Ok(Changed::NOTHING);
                }
                self.admin = Some(member.client_id.clone());
                self.admin_away_since = None;
                // Only the list moves; the playhead does not, so no new `seq`.
                return Ok(Changed::ROSTER);
            }
        };

        Ok(self.bump(changed))
    }

    /// Every accepted change to the playhead moves `seq` on, so peers can tell a
    /// newer snapshot from an older one arriving late.
    fn bump(&mut self, changed: Changed) -> Changed {
        if changed.state {
            self.seq += 1;
        }
        changed
    }
}

struct ReturnSeat {
    prior_peer: u64,
    generation: u64,
    until: i64,
    social: Social,
    votes: Vec<u64>,
    station: Option<String>,
    led: bool,
}

#[derive(Default)]
struct Room {
    disconnect: HashMap<u64, tokio::sync::oneshot::Sender<()>>,
    removed: HashMap<String, i64>,
    returning: HashMap<String, ReturnSeat>,
    peers: HashMap<u64, Peer>,
    state: RoomState,
    /// Set while nobody is connected. The room and its queue are kept so a
    /// listener who steps out can come back to them, but not for ever — see
    /// [`EMPTY_ROOM_TTL`].
    empty_since: Option<std::time::Instant>,
}

impl Room {
    /// Sends a frame to every peer, the sender included: the relay's answer is
    /// the truth even for whoever asked for it.
    fn tell_everyone(&self, msg: &ServerMsg) {
        let frame = encode(msg);
        for peer in self.peers.values() {
            let _ = peer.tx.send(frame.clone());
        }
    }

    fn publish(&self, changed: Changed) {
        if changed.queue {
            self.tell_everyone(&ServerMsg::Queue {
                revision: self.state.queue_revision,
                tracks: self.state.queue.clone(),
            });
        }
        if changed.state {
            self.tell_everyone(&ServerMsg::State {
                state: self.state.snapshot(),
            });
        }
        if changed.roster {
            self.publish_roster();
        }
    }

    /// Sends a frame to one peer, if it is here.
    fn tell(&self, peer: u64, msg: &ServerMsg) {
        if let Some(peer) = self.peers.get(&peer) {
            let _ = peer.tx.send(encode(msg));
        }
    }

    /// The room as somebody choosing where to go sees it.
    fn listing(&self, name: &str) -> RoomListing {
        RoomListing {
            name: name.to_string(),
            listeners: self.roster().into_iter().map(|entry| entry.name).collect(),
            track: self
                .state
                .queue
                .get(self.state.index)
                .map(|track| format!("{} — {}", track.artist, track.title)),
            playing: self.state.playing || self.state.barrier.is_some(),
            wave: self.state.station.is_some(),
        }
    }

    /// Everyone currently offering to serve cached tracks.
    fn shares(&self) -> Vec<PeerShare> {
        let mut shares: Vec<PeerShare> =
            self.peers.values().filter_map(|p| p.share.clone()).collect();
        // Ordered so an unchanged room produces an identical frame; without it
        // the map would come out in `HashMap` order and look different every
        // time, which the clients would take for a change.
        shares.sort_by_key(|share| share.peer);
        shares
    }

    /// Everybody in the room, in the order they arrived.
    fn roster(&self) -> Vec<RosterEntry> {
        let mut roster: Vec<RosterEntry> = self
            .peers
            .iter()
            .map(|(id, peer)| RosterEntry {
                peer: *id,
                name: peer.name.clone(),
                admin: self.state.is_admin(*id),
                plus: self.state.members.get(id).and_then(|member| member.plus),
                feeds: self.state.feeder() == Some(*id),
                social: self.state.members.get(id).map(|m| ymsync_proto::message::Social {
                    round: self.state.round, ..m.social
                }),
            })
            .collect();
        // Ids are handed out in arrival order, so this is also «who came first».
        roster.sort_by_key(|entry| entry.peer);
        roster
    }

    /// Tells the room who is in it. Whole, like the sharing map: it only moves
    /// when somebody joins, leaves or renames themselves.
    fn publish_roster(&self) {
        self.tell_everyone(&ServerMsg::Roster {
            feed: Some(self.state.room_feed()),
            peers: self.roster(),
        });
    }

    /// Tells the room who can serve what. Sent whole rather than as a diff: the
    /// list only moves when somebody finishes a download or leaves, so there is
    /// nothing to gain from tracking deltas.
    fn publish_shares(&self) {
        self.tell_everyone(&ServerMsg::Shares {
            peers: self.shares(),
        });
    }
}

type Rooms = Arc<Mutex<HashMap<String, Room>>>;

fn error_message(code: &str) -> &'static str {
    match code {
        "list_full" => "в плейлисте может быть до 60 треков",
        "list_duplicate" => "этот трек уже в плейлисте",
        "list_changed" => "плейлист изменился, проверьте его и повторите действие",
        "list_title" => "укажите название плейлиста",
        "locked" => "управление доступно только ведущему",
        "slow_down" => "подождите секунду перед отправкой",
        "full_picks" => "в комнате уже 20 предложений",
        "bad_track" => "не удалось прочитать трек",
        "already_suggested" => "этот трек уже предложили",
        "gone" => "предложение уже снято или играет",
        "empty_queue" => "в комнате нечего играть",
        "queue_too_long" => "очередь не может быть такой длинной",
        "no_such_index" => "в очереди нет такого номера",
        "end_of_queue" => "это последний трек в очереди",
        "station_taken" => "волну в этой комнате уже ведёт другой участник",
        "room_started" => "в комнате уже выбрана музыка",
        "invalid_track" => "не удалось продолжить текущий трек волны",
        "station_owned" => "волну ведёт другой участник: менять очередь и режим может только он",
        "needs_plus" => "без Плюса волну включить нельзя: её включает участник с подпиской",
        "no_plus" => "у этого участника нет Плюса: вести волну он не может",
        "no_station" => "в комнате не играет волна",
        "not_admin" => "это может только админ комнаты",
        "no_such_peer" => "этого участника уже нет в комнате",
        "old_client" => "у этого участника старая версия мода: админом его не сделать",
        "too_many_shares" => "слишком много треков в одном объявлении о раздаче",
        _ => "команда отклонена",
    }
}

/// Moves every room on when its current track has played out, and forgets rooms
/// that have stood empty for too long. See [`ADVANCE_TICK`] for why this is one
/// shared ticker.
async fn advance_ended_tracks(rooms: Rooms, mut shutdown: watch::Receiver<bool>) {
    let mut ticker = tokio::time::interval(ADVANCE_TICK);
    loop {
        tokio::select! {
            _ = ticker.tick() => {}
            _ = shutdown.changed() => return,
        }
        let mut guard = rooms.lock().await;
        let now = unix_ms();

        for (name, room) in guard.iter_mut() {
            room.expire_seats(now);
            // An empty room is frozen on purpose; never run its queue down with
            // nobody listening.
            if room.peers.is_empty() {
                continue;
            }
            room.state.measure_listening(now);
            let revision = room.state.queue_revision;
            if room.state.advance_if_ended(now) {
                debug!(room = %name, index = room.state.index, playing = room.state.playing, "track ended");
                room.publish(Changed { queue: room.state.queue_revision != revision, ..Changed::STATION });
            }
            if room.state.expire_barrier(now) {
                debug!(room = %name, "not everyone was ready in time; starting anyway");
                room.publish(Changed::STATE);
            }
            if std::mem::take(&mut room.state.listening.pending) {
                room.publish_roster();
            }
            if room.state.expire_admin(now) {
                info!(room = %name, "admin away too long; the role passes on");
                room.publish_roster();
            }
        }

        guard.retain(|name, room| {
            let expired = room
                .empty_since
                .is_some_and(|since| since.elapsed() >= EMPTY_ROOM_TTL);
            if expired {
                info!(room = %name, "empty for too long; forgetting its queue");
            }
            !expired
        });
    }
}

async fn serve(
    stream: TcpStream,
    addr: SocketAddr,
    id: u64,
    rooms: Rooms,
    policy: Arc<Policy>,
) -> Result<()> {
    // Nagle would add tens of milliseconds to the small, latency-critical state
    // and clock frames.
    let _ = stream.set_nodelay(true);

    let ws = tokio_tungstenite::accept_async(stream)
        .await
        .context("websocket handshake")?;
    let (mut ws_tx, mut ws_rx) = ws.split();
    let (tx, mut rx) = mpsc::unbounded_channel::<Message>();

    let writer = tokio::spawn(async move {
        while let Some(msg) = rx.recv().await {
            if ws_tx.send(msg).await.is_err() {
                break;
            }
        }
        let _ = ws_tx.close().await;
    });

    let result = session(&mut ws_rx, &tx, id, addr, &rooms, &policy).await;

    // Dropping our sender ends the writer loop once everything queued (an error
    // frame, a peer notification) has actually been flushed.
    drop(tx);
    let _ = tokio::time::timeout(Duration::from_secs(2), writer).await;
    result
}

async fn session(
    ws_rx: &mut WsRead,
    tx: &mpsc::UnboundedSender<Message>,
    id: u64,
    addr: SocketAddr,
    rooms: &Rooms,
    policy: &Policy,
) -> Result<()> {
    let token = policy.token.as_str();
    let hello = match tokio::time::timeout(HELLO_TIMEOUT, next_client_msg(ws_rx)).await {
        Err(_) => {
            reject(tx, "timeout", "no hello within 10s");
            return Ok(());
        }
        Ok(None) => return Ok(()),
        Ok(Some(msg)) => msg,
    };

    let (room_name, client, name, reports_ready, mut client_id, plus, credential) = match hello {
        // Not a member of anything: the list, and goodbye. The password is
        // asked for because the names of rooms and of who is in them are the
        // room's business, unlike the bare counts LAN discovery hands out.
        ClientMsg::ListRooms {
            protocol,
            token: given,
        } => {
            if protocol != PROTOCOL_VERSION {
                reject(
                    tx,
                    "protocol",
                    &format!("relay speaks protocol {PROTOCOL_VERSION}, client speaks {protocol}"),
                );
                return Ok(());
            }
            if !secret_eq(token, &given) {
                warn!(peer = id, %addr, "rejected room list: bad token");
                reject(tx, "unauthorized", "bad room token");
                return Ok(());
            }
            let _ = tx.send(encode(&ServerMsg::Rooms {
                rooms: listings(rooms).await,
            }));
            return Ok(());
        }
        ClientMsg::Hello {
            protocol,
            room,
            token: given,
            client,
            name,
            reports_ready,
            client_id,
            plus,
        } => {
            if protocol != PROTOCOL_VERSION {
                reject(
                    tx,
                    "protocol",
                    &format!("relay speaks protocol {PROTOCOL_VERSION}, client speaks {protocol}"),
                );
                return Ok(());
            }
            if policy.gate.is_none() && !secret_eq(token, &given) {
                warn!(peer = id, %addr, "rejected: bad room token");
                reject(tx, "unauthorized", "bad room token");
                return Ok(());
            }
            if policy.only_room.as_ref().is_some_and(|allowed| allowed != &room) {
                reject(tx, "bad_room", "this invitation is for another room");
                return Ok(());
            }
            if room.is_empty() || room.len() > MAX_ROOM_LEN {
                reject(tx, "bad_room", "room must be 1..=64 characters");
                return Ok(());
            }
            let client_id: String = client_id.trim().chars().take(64).collect();
            (room, client, clean_name(&name), reports_ready, client_id, plus, given)
        }
        _ => {
            reject(tx, "expected_hello", "first message must be hello");
            return Ok(());
        }
    };

    let (disconnect, kicked) = tokio::sync::oneshot::channel();
    // Admission and seat allocation share the same lock.
    let peers = {
        let mut guard = rooms.lock().await;
        let room = guard.entry(room_name.clone()).or_default();
        let now = unix_ms();
        if let Some(gate) = &policy.gate {
            if secret_eq(token, &credential) {
                room.state.feed.locked = gate.locked;
            } else {
                if room.state.admin_peer().is_none() || !gate.accepts(&credential) {
                    reject(tx, "unauthorized", "invalid or expired invitation");
                    return Ok(());
                }
                if room.peers.len() >= gate.limit {
                    reject(tx, "full", "room full");
                    return Ok(());
                }
                client_id = format!("guest:{client_id}");
            }
        }
        room.expire_seats(now);
        if room.removed.contains_key(&client_id) {
            reject(tx, "removed", "Ведущий исключил вас из комнаты");
            return Ok(());
        }
        room.disconnect.insert(id, disconnect);
        room.peers.insert(
            id,
            Peer {
                tx: tx.clone(),
                share: None,
                name,
            },
        );
        // Someone is listening again, so the room is no longer up for reaping.
        room.empty_since = None;
        // Waited for from the next track on; whatever is being held right now
        // started before this peer was here.
        if reports_ready {
            room.state.reporter_joined(id);
        }
        room.state.measure_listening(now);
        room.state.member_joined(id, client_id.clone(), plus);
        room.state.members.get_mut(&id).unwrap().name = room.peers[&id].name.clone();
        let resume = room.restore_seat(id, &client_id);
        let peers = room.peers.len();

        for (other_id, peer) in &room.peers {
            if *other_id != id {
                let _ = peer.tx.send(encode(&ServerMsg::Peer {
                    joined: true,
                    peers,
                }));
            }
        }

        let _ = tx.send(encode(&ServerMsg::Welcome {
            protocol: PROTOCOL_VERSION,
            server_ms: unix_ms(),
            peers,
            you: id,
            waits_for_ready: true,
        }));
        // Everybody, the newcomer included, gets the list with the newcomer in it.
        room.publish_roster();
        // Who can serve cached tracks, before anything that could start a load:
        // the state below is what makes a peer fetch a track, and by then it
        // should already know whether a neighbour has it. Sent even when empty,
        // so joining an idle room means "the map is empty", not "no map yet".
        let _ = tx.send(encode(&ServerMsg::Shares {
            peers: room.shares(),
        }));
        // Then hand the newcomer the room as it stands. The queue goes before
        // the state so the state's `index` already means something on arrival.
        if !room.state.queue.is_empty() {
            let _ = tx.send(encode(&ServerMsg::Queue {
                revision: room.state.queue_revision,
                tracks: room.state.queue.clone(),
            }));
            let _ = tx.send(encode(&ServerMsg::State {
                state: room.state.snapshot(),
            }));
        }
        if let Some(station) = resume {
            room.publish(Changed::STATE);
            room.tell(id, &ServerMsg::TakeStation { id: station });
        }
        peers
    };
    info!(peer = id, %addr, room = %room_name, client = %client, peers, "joined");

    let outcome = tokio::select! {
        biased;
        _ = kicked => Ok(()),
        result = pump(ws_rx, tx, id, addr, &room_name, rooms, policy.lan_share) => result,
    };

    // Leave.
    let mut guard = rooms.lock().await;
    if let Some(room) = guard.get_mut(&room_name) {
        // A peer that has gone cannot serve anything, and its endpoint is stale
        // the moment its socket closes.
        if room.disconnect.remove(&id).is_some() {
            room.keep_seat(id, unix_ms());
        }
        let was_sharing = room
            .peers
            .remove(&id)
            .is_some_and(|peer| peer.share.is_some());
        // Nobody waits for a peer that is gone.
        room.state.measure_listening(unix_ms());
        let released = room.state.peer_left(id, unix_ms());
        if room.state.feeder() == Some(id)
            && room.state.members.get(&id).is_some_and(|m| m.social.mix)
            && let Some(next) = room.state.next_picker(id)
            && let Some((station, owner)) = &mut room.state.station
        {
            *owner = Some(next);
            let claim = station.clone();
            room.state.seq += 1;
            room.tell(next, &ServerMsg::TakeStation { id: claim });
            room.publish(Changed::STATE);
        }
        room.state.member_left(id, unix_ms());

        // The wave outlives its feeder. Dropping the claim outright used to mean
        // the room played out what was queued and then sat in silence for good —
        // and rejoining did not help, because nothing said the wave was still
        // meant to be on. The station stays, marked as needing a feeder, and the
        // next peer to notice picks it up.
        let orphaned_station = match &mut room.state.station {
            Some((_, owner)) if *owner == Some(id) => {
                *owner = None;
                room.state.seq += 1;
                true
            }
            _ => false,
        };
        if orphaned_station {
            info!(peer = id, room = %room_name, "station feeder left; wave waits for another");
        }

        let peers = room.peers.len();
        room.tell_everyone(&ServerMsg::Peer {
            joined: false,
            peers,
        });
        room.publish_roster();
        if released {
            room.publish(Changed::STATE);
        }
        if orphaned_station {
            room.publish(Changed::STATE);
        }
        if was_sharing {
            room.publish_shares();
        }

        // The room outlives its last listener: someone who queued «Мне
        // нравится», closed the app and came back would otherwise find an empty
        // room. Protocol 2 could delete it here because the relay held nothing;
        // now the queue lives here and is worth keeping.
        //
        // The playhead is frozen on the way out, or the ticker below would run
        // the whole queue down while nobody is listening, and the room would be
        // somewhere else entirely by the time anyone returns.
        if room.peers.is_empty() {
            if room.state.playing {
                room.state.position_ms = room.state.derived_position_ms(unix_ms());
                room.state.playing = false;
                room.state.at_server_ms = unix_ms();
                room.state.seq += 1;
            }
            room.empty_since = Some(std::time::Instant::now());
            info!(room = %room_name, "room is empty; queue kept, playhead frozen");
        }
    }
    info!(peer = id, room = %room_name, "left");

    outcome
}

async fn pump(
    ws_rx: &mut WsRead,
    tx: &mpsc::UnboundedSender<Message>,
    id: u64,
    addr: SocketAddr,
    room_name: &str,
    rooms: &Rooms,
    lan_share: bool,
) -> Result<()> {
    loop {
        let msg = match tokio::time::timeout(IDLE_TIMEOUT, next_client_msg(ws_rx)).await {
            Err(_) => {
                debug!(peer = id, "idle timeout");
                return Ok(());
            }
            Ok(None) => return Ok(()),
            Ok(Some(msg)) => msg,
        };

        match msg {
            // Answered inline rather than through the room, so the timestamp is
            // taken as close as possible to the read.
            ClientMsg::TimeReq { c0 } => {
                let _ = tx.send(encode(&ServerMsg::TimeRes { c0, s: unix_ms() }));
            }
            ClientMsg::Do { command } => {
                let station_claim = matches!(command, Command::SetStation { .. });
                let mut guard = rooms.lock().await;
                let Some(room) = guard.get_mut(room_name) else {
                    continue;
                };
                if !room.disconnect.contains_key(&id) { return Ok(()); }
                if let Command::Room { action: RoomAction::Remove { peer } } = command {
                    if !room.remove_listener(id, peer, unix_ms()) {
                        reject(tx, "not_admin", "Нельзя исключить этого участника");
                    }
                    continue;
                }
                let feeder_before = room.state.feeder();
                // A feeder handing its own wave on has to hear it went too; one
                // switching its own wave off already knows.
                let handing = matches!(command, Command::AdoptWave { .. } | Command::Room { action: RoomAction::ListPlay { .. } } | Command::HandStation { .. } | Command::WavePick { .. } | Command::JoinMix { .. });
                match room.state.apply(command, id, unix_ms()) {
                    Ok(changed) => {
                        room.publish(changed);
                        let station = room.state.station.as_ref().map(|(id, _)| id.clone());
                        let feeder = room.state.feeder();
                        // The admin switched the wave off or gave it away, or it
                        // was handed on: whoever fed it has to stop, and hear why.
                        if let Some(before) = feeder_before
                            && (before != id || handing)
                            && feeder != Some(before)
                        {
                            room.tell(
                                before,
                                &ServerMsg::Station {
                                    id: station.clone(),
                                    yours: false,
                                    taken: true,
                                },
                            );
                        }
                        // Handed to somebody — the admin's own self included: they
                        // start feeding it from their own account.
                        if let (Some(feeder), Some(station)) = (feeder, station.as_ref())
                            && (feeder != id || handing)
                            && Some(feeder) != feeder_before
                        {
                            room.tell(feeder, &ServerMsg::TakeStation { id: station.clone() });
                        }
                        if station_claim {
                            // Only the claimant needs to know it won: it is the
                            // one that has to start feeding.
                            let _ = tx.send(encode(&ServerMsg::Station {
                                id: station,
                                yours: true,
                                taken: false,
                            }));
                        }
                    }
                    Err(code) => {
                        debug!(peer = id, code, "command rejected");
                        if station_claim {
                            let _ = tx.send(encode(&ServerMsg::Station {
                                id: room.state.station.as_ref().map(|(id, _)| id.clone()),
                                yours: false,
                                taken: false,
                            }));
                        }
                        reject(tx, code, error_message(code));
                    }
                }
            }
            ClientMsg::Share { port, tracks } => {
                // Not an error to the peer: it announces on every cache change and
                // has no way to know this relay faces the internet. The map it
                // got on joining was empty, and it stays that way.
                if !lan_share {
                    continue;
                }
                if tracks.len() > MAX_SHARED {
                    reject(tx, "too_many_shares", error_message("too_many_shares"));
                    continue;
                }
                let mut guard = rooms.lock().await;
                let Some(room) = guard.get_mut(room_name) else {
                    continue;
                };
                let offer = port.map(|port| PeerShare {
                    peer: id,
                    endpoint: endpoint_for(addr, port),
                    tracks,
                });
                let Some(peer) = room.peers.get_mut(&id) else {
                    continue;
                };
                // Peers re-announce whenever their cache moves, and an
                // announcement that says nothing new must not put a frame on
                // every other peer's socket.
                if peer.share == offer {
                    continue;
                }
                debug!(
                    peer = id,
                    serving = offer.as_ref().map_or(0, |o| o.tracks.len()),
                    "sharing offer updated"
                );
                peer.share = offer;
                room.publish_shares();
            }
            ClientMsg::Ready { barrier } => {
                let mut guard = rooms.lock().await;
                let Some(room) = guard.get_mut(room_name) else {
                    continue;
                };
                if room.state.ready(id, barrier, unix_ms()) {
                    debug!(room = %room_name, "everyone is ready; starting");
                    room.publish(Changed::STATE);
                }
            }
            ClientMsg::SetName { name } => {
                let name = clean_name(&name);
                let mut guard = rooms.lock().await;
                let Some(room) = guard.get_mut(room_name) else {
                    continue;
                };
                let Some(peer) = room.peers.get_mut(&id) else {
                    continue;
                };
                if peer.name == name {
                    continue;
                }
                peer.name = name.clone();
                if let Some(member) = room.state.members.get_mut(&id) { member.name = name; }
                room.publish_roster();
            }
            ClientMsg::Bye => {
                if let Some(room) = rooms.lock().await.get_mut(room_name) {
                    room.disconnect.remove(&id);
                }
                return Ok(());
            }
            ClientMsg::Hello { .. } | ClientMsg::ListRooms { .. } => {
                debug!(peer = id, "ignoring a second hello");
            }
        }
    }
}

/// Reads until the next decodable [`ClientMsg`], skipping frames we do not use.
/// Returns `None` when the peer goes away.
async fn next_client_msg(ws_rx: &mut WsRead) -> Option<ClientMsg> {
    loop {
        match ws_rx.next().await? {
            Ok(Message::Text(text)) => match serde_json::from_str::<ClientMsg>(text.as_str()) {
                Ok(msg) => return Some(msg),
                Err(err) => debug!(%err, "undecodable frame"),
            },
            Ok(Message::Close(_)) => return None,
            // Ping/Pong are answered by tungstenite itself.
            Ok(_) => {}
            Err(err) => {
                debug!(%err, "read error");
                return None;
            }
        }
    }
}

fn reject(tx: &mpsc::UnboundedSender<Message>, code: &str, message: &str) {
    let _ = tx.send(encode(&ServerMsg::Error {
        code: code.to_string(),
        message: message.to_string(),
    }));
}

/// Pairs the address a peer's own connection arrives on with the port it says
/// its file server listens on.
///
/// The peer never names an address itself, and this is why: a machine with a VPN
/// adapter, a Hyper-V switch and Wi-Fi has several, and picking the one the rest
/// of the room can actually reach is guesswork from the inside. From here it is
/// not a guess — the socket carrying this very announcement came from it.
///
/// Two consequences worth knowing. A peer that reached the relay over loopback
/// gets a loopback endpoint, which is right for two players on one machine and
/// useless for anybody else — so an app hosting a room dials its own LAN
/// address rather than `127.0.0.1`. And a link-local IPv6 peer gets an endpoint
/// without its zone index, since a URL has nowhere to put one; on such a network
/// IPv4 is the path that works.
fn endpoint_for(addr: SocketAddr, port: u16) -> String {
    // Formatting a `SocketAddr` rather than the bare IP is what brackets an IPv6
    // literal, which a URL requires.
    format!("http://{}", SocketAddr::new(addr.ip(), port))
}

fn encode(msg: &ServerMsg) -> Message {
    // ServerMsg is plain data, so this cannot fail in practice; sending an
    // empty object keeps the signature infallible rather than panicking.
    Message::text(serde_json::to_string(msg).unwrap_or_else(|_| "{}".to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn track(id: &str, duration_ms: u64) -> TrackRef {
        TrackRef {
            track_id: id.into(),
            album_id: None,
            album: None,
            title: format!("t{id}"),
            artist: "a".into(),
            duration_ms,
            cover_uri: None,
        }
    }

    /// Rooms as the discovery answer sees them: only membership matters, so the
    /// peers can be empty maps.
    async fn rooms_named(names: &[&str]) -> Rooms {
        let mut map = HashMap::new();
        for name in names {
            map.insert((*name).to_string(), Room::default());
        }
        Arc::new(Mutex::new(map))
    }

    #[test]
    fn only_the_host_can_adopt_a_live_wave_once() {
        let mut state = RoomState::default();
        state.member_joined(1, "host".into(), Some(true));
        state.member_joined(2, "guest".into(), Some(true));
        state.reporting.insert(1);
        let wave = Command::AdoptWave {
            track: track("live", 180_000),
            position_ms: 73_456,
            id: "genre:rock".into(),
        };
        assert_eq!(state.apply(wave.clone(), 2, 1000), Err("not_admin"));
        let changed = state.apply(wave.clone(), 1, 1000).unwrap();
        assert!(changed.queue && changed.state && changed.roster);
        let live = state.snapshot();
        assert!(live.playing && live.waiting.is_none());
        assert_eq!(live.position_ms, 73_456);
        assert_eq!(live.track, Some(track("live", 180_000)));
        assert_eq!(state.feeder(), Some(1));
        assert_eq!(state.apply(wave, 1, 2000), Err("room_started"));
        state.apply(Command::Enqueue { tracks: vec![track("next", 120_000)] }, 1, 3000).unwrap();
        assert_eq!(state.snapshot().at_server_ms, 1000);
        assert_eq!(state.snapshot().position_ms, 73_456);
        assert_eq!(state.queue.len(), 2);
    }

    fn room_with_two_tracks(now: i64) -> RoomState {
        let mut state = RoomState::default();
        state
            .apply(
                Command::SetQueue {
                    tracks: vec![track("1", 10_000), track("2", 20_000)],
                    start: 0,
                },
                1,
                now,
            )
            .unwrap();
        state
    }

    #[test]
    fn setting_a_queue_starts_playing_it() {
        let state = room_with_two_tracks(1_000);
        assert_eq!(state.index, 0);
        assert!(state.playing);
        assert_eq!(state.position_ms, 0);
        assert_eq!(state.at_server_ms, 1_000);
        assert_eq!(state.queue_revision, 1);
    }

    #[test]
    fn commands_from_different_peers_share_one_sequence() {
        let mut state = room_with_two_tracks(1_000);
        let after_queue = state.seq;
        state.apply(Command::Pause, 7, 2_000).unwrap();
        state.apply(Command::Resume, 9, 3_000).unwrap();
        assert_eq!(state.seq, after_queue + 2, "every peer bumps the same seq");
    }

    #[test]
    fn pause_freezes_the_derived_position() {
        let mut state = room_with_two_tracks(1_000);
        state.apply(Command::Pause, 1, 4_000).unwrap();
        assert!(!state.playing);
        assert_eq!(state.position_ms, 3_000);
        assert_eq!(state.derived_position_ms(60_000), 3_000);
    }

    #[test]
    fn resume_keeps_the_position_and_re_anchors() {
        let mut state = room_with_two_tracks(1_000);
        state.apply(Command::Pause, 1, 4_000).unwrap();
        state.apply(Command::Resume, 2, 9_000).unwrap();
        assert_eq!(state.position_ms, 3_000);
        assert_eq!(state.at_server_ms, 9_000);
        assert_eq!(state.derived_position_ms(10_000), 4_000);
    }

    #[test]
    fn pausing_twice_changes_nothing_the_second_time() {
        let mut state = room_with_two_tracks(1_000);
        state.apply(Command::Pause, 1, 4_000).unwrap();
        let seq = state.seq;
        assert_eq!(state.apply(Command::Pause, 2, 5_000), Ok(Changed::NOTHING));
        assert_eq!(state.seq, seq, "a no-op must not bump seq");
    }

    #[test]
    fn seek_is_clamped_to_the_track() {
        let mut state = room_with_two_tracks(1_000);
        state
            .apply(Command::Seek { position_ms: 99_000 }, 1, 2_000)
            .unwrap();
        assert_eq!(state.position_ms, 10_000);
    }

    #[test]
    fn enqueue_appends_without_disturbing_playback() {
        let mut state = room_with_two_tracks(1_000);
        let changed = state
            .apply(
                Command::Enqueue {
                    tracks: vec![track("3", 30_000)],
                },
                2,
                5_000,
            )
            .unwrap();
        assert_eq!(changed, Changed::BOTH);
        assert_eq!(state.queue.len(), 3);
        assert_eq!(state.index, 0, "what was playing keeps playing");
        assert_eq!(state.at_server_ms, 1_000, "the anchor is left alone");
    }

    #[test]
    fn enqueue_into_an_empty_room_starts_playing() {
        let mut state = RoomState::default();
        state
            .apply(
                Command::Enqueue {
                    tracks: vec![track("1", 10_000)],
                },
                1,
                500,
            )
            .unwrap();
        assert!(state.playing);
        assert_eq!(state.index, 0);
    }

    #[test]
    fn enqueue_picks_up_a_queue_that_played_itself_out() {
        let mut state = room_with_two_tracks(0);
        // Run both tracks to the end.
        assert!(state.advance_if_ended(10_000));
        assert!(state.advance_if_ended(30_000 + NATURAL_GAP_MS));
        assert!(!state.playing, "the queue is spent");

        state
            .apply(
                Command::Enqueue {
                    tracks: vec![track("3", 30_000)],
                },
                2,
                40_000,
            )
            .unwrap();
        assert!(state.playing, "a station batch must not land in silence");
        assert_eq!(state.index, 2);
        assert_eq!(state.position_ms, 0);
    }

    #[test]
    fn a_track_ends_into_the_next_one() {
        let mut state = room_with_two_tracks(0);
        assert!(!state.advance_if_ended(9_999));
        assert!(state.advance_if_ended(10_000));
        assert_eq!(state.index, 1);
        assert_eq!(state.position_ms, 0);
        assert!(state.playing);
    }

    /// Every player already moves on by itself as a track ends: holding the next
    /// one for «ready» only let them run ahead of a stopped room clock.
    #[test]
    fn a_track_that_ends_by_itself_runs_into_the_next_without_a_wait() {
        let mut state = room_waiting_for_two();
        let barrier = state.snapshot().waiting.unwrap();
        state.ready(1, barrier, 1_200);
        state.ready(2, barrier, 1_300);
        // Track «1» started at 1 300 + the lead and lasts 10 s; the ticker only
        // notices 70 ms after it ended.
        let ended = 1_300 + START_LEAD_MS + 10_000;
        let seq = state.seq;
        assert!(state.advance_if_ended(ended + 70));
        assert_eq!(state.index, 1);
        assert_eq!(state.snapshot().waiting, None, "nobody is waited for");
        assert!(state.playing);
        assert_eq!(
            state.at_server_ms,
            ended + NATURAL_GAP_MS,
            "anchored where the last track ended, after the app's own gap"
        );
        assert_eq!(state.derived_position_ms(ended + NATURAL_GAP_MS + 70), 70);
        assert!(state.seq > seq);
    }

    /// A change somebody asked for still gathers everyone first: the players are
    /// all elsewhere and each has to load the track.
    #[test]
    fn a_skip_still_waits_for_everyone() {
        let mut state = room_waiting_for_two();
        let barrier = state.snapshot().waiting.unwrap();
        state.ready(1, barrier, 1_200);
        state.ready(2, barrier, 1_300);
        state.apply(Command::Next, 2, 3_000).unwrap();
        assert!(state.snapshot().waiting.is_some());
        assert!(!state.playing);
    }

    #[test]
    fn repeat_one_runs_into_the_same_track_without_a_wait() {
        let mut state = room_waiting_for_two();
        state.apply(Command::SetRepeat { mode: RepeatMode::One }, 1, 1_000).unwrap();
        let barrier = state.snapshot().waiting.unwrap();
        state.ready(1, barrier, 1_000);
        state.ready(2, barrier, 1_000);
        let ended = 1_000 + START_LEAD_MS + 10_000;
        assert!(state.advance_if_ended(ended + 50));
        assert_eq!(state.index, 0);
        assert_eq!(state.snapshot().waiting, None);
        assert_eq!(state.at_server_ms, ended + NATURAL_GAP_MS);
    }

    /// The queue of a wave somebody is feeding is theirs while they are here.
    #[test]
    fn only_the_feeder_reshapes_the_queue_of_a_wave() {
        let mut state = room_with_two_tracks(0);
        state.apply(Command::SetStation { id: Some("{\"seeds\":[\"genre:rnb\"]}".into()) }, 1, 0).unwrap();
        for command in [
            Command::SetQueue { tracks: vec![track("x", 1_000)], start: 0 },
            Command::Enqueue { tracks: vec![track("x", 1_000)] },
            Command::PlayNext { tracks: vec![track("x", 1_000)] },
            Command::PlayIndex { index: 1 },
            Command::SetShuffle { on: true },
        ] {
            assert_eq!(state.apply(command, 2, 1_000), Err("station_owned"));
        }
        assert_eq!(ids(&state), ["1", "2"]);
        assert_eq!(state.apply(Command::SetStation { id: Some("genre:rock".into()) }, 2, 1_000), Err("station_taken"));
        // Playback is everybody's.
        assert!(state.apply(Command::Pause, 2, 1_000).is_ok());
        assert!(state.apply(Command::Next, 2, 1_100).is_ok());
        // The feeder may.
        assert!(state.apply(Command::Enqueue { tracks: vec![track("3", 1_000)] }, 1, 1_200).is_ok());
        // Once the feeder has gone, the wave is anybody's.
        state.peer_left(1, 2_000);
        if let Some((_, owner)) = state.station.as_mut() {
            *owner = None;
        }
        assert!(state.apply(Command::PlayIndex { index: 0 }, 2, 2_100).is_ok());
    }

    #[test]
    fn the_last_track_stops_on_itself() {
        let mut state = room_with_two_tracks(0);
        state.advance_if_ended(10_000);
        assert!(state.advance_if_ended(30_000 + NATURAL_GAP_MS));
        assert!(!state.playing);
        assert_eq!(state.index, 1, "we stay on the last track, not past it");
        assert_eq!(state.position_ms, 20_000);
        assert!(state.played_out());
    }

    fn ids(state: &RoomState) -> Vec<&str> {
        state.queue.iter().map(|t| t.track_id.as_str()).collect()
    }

    fn room_of(count: usize) -> RoomState {
        let mut state = RoomState::default();
        state
            .apply(
                Command::SetQueue {
                    tracks: (1..=count).map(|i| track(&i.to_string(), 10_000)).collect(),
                    start: 0,
                },
                1,
                0,
            )
            .unwrap();
        state
    }

    #[test]
    fn play_next_goes_right_after_the_current_track_without_interrupting_it() {
        let mut state = room_of(3);
        state.apply(Command::Next, 1, 1_000).unwrap(); // now on «2», anchored at 1 000
        let changed = state
            .apply(Command::PlayNext { tracks: vec![track("x", 5_000), track("y", 5_000)] }, 1, 2_000)
            .unwrap();
        assert_eq!(ids(&state), ["1", "2", "x", "y", "3"]);
        assert_eq!(state.index, 1, "what plays stays put");
        assert!(changed.queue);
        // The playhead's anchor is untouched: «2» keeps playing from where it was.
        assert!(state.playing);
        assert_eq!(state.position_ms, 0);
        assert_eq!(state.at_server_ms, 1_000);
    }

    #[test]
    fn play_next_on_an_empty_room_simply_plays() {
        let mut state = RoomState::default();
        state.apply(Command::PlayNext { tracks: vec![track("x", 5_000)] }, 1, 0).unwrap();
        assert_eq!(ids(&state), ["x"]);
        assert!(state.playing);
    }

    #[test]
    fn repeat_one_plays_the_same_track_again() {
        let mut state = room_with_two_tracks(0);
        state.apply(Command::SetRepeat { mode: RepeatMode::One }, 1, 0).unwrap();
        assert!(state.advance_if_ended(10_000));
        assert_eq!(state.index, 0);
        assert!(state.playing);
        assert_eq!(state.position_ms, 0);
        // A skip is still a skip.
        state.apply(Command::Next, 1, 11_000).unwrap();
        assert_eq!(state.index, 1);
    }

    #[test]
    fn repeat_all_goes_round_after_the_last_track() {
        let mut state = room_with_two_tracks(0);
        state.apply(Command::SetRepeat { mode: RepeatMode::All }, 1, 0).unwrap();
        state.advance_if_ended(10_000);
        assert!(state.advance_if_ended(30_000 + NATURAL_GAP_MS));
        assert_eq!(state.index, 0, "back to the first track");
        assert!(state.playing);
        // And «next» on the last track goes round too, instead of refusing.
        state.apply(Command::Next, 1, 31_000).unwrap();
        state.apply(Command::Next, 1, 32_000).unwrap();
        assert_eq!(state.index, 0);
    }

    #[test]
    fn the_modes_reach_everybody_in_the_snapshot() {
        let mut state = room_with_two_tracks(0);
        state.apply(Command::SetRepeat { mode: RepeatMode::All }, 1, 0).unwrap();
        state.apply(Command::SetShuffle { on: true }, 1, 0).unwrap();
        let snapshot = state.snapshot();
        assert_eq!(snapshot.repeat, RepeatMode::All);
        assert!(snapshot.shuffle);
        // Setting what is already set changes nothing and says nothing.
        assert_eq!(state.apply(Command::SetRepeat { mode: RepeatMode::All }, 1, 0), Ok(Changed::NOTHING));
    }

    #[test]
    fn shuffle_reorders_only_what_is_still_to_come() {
        let mut state = room_of(30);
        state.apply(Command::PlayIndex { index: 4 }, 1, 0).unwrap();
        let before: Vec<String> = state.queue.iter().map(|t| t.track_id.clone()).collect();

        let changed = state.apply(Command::SetShuffle { on: true }, 1, 0).unwrap();
        assert!(changed.queue);

        // Played and playing tracks are where they were.
        assert_eq!(ids(&state)[..5], ["1", "2", "3", "4", "5"]);
        assert_eq!(state.index, 4);
        // The rest are the same tracks, very probably not in the same order.
        let mut after: Vec<String> = state.queue.iter().map(|t| t.track_id.clone()).collect();
        assert_ne!(after, before, "25 tracks shuffled into their own order is vanishingly unlikely");
        after.sort();
        let mut sorted = before.clone();
        sorted.sort();
        assert_eq!(after, sorted, "nothing lost, nothing doubled");
    }

    #[test]
    fn tracks_added_while_shuffled_land_among_the_upcoming_ones() {
        let mut state = room_of(3);
        state.apply(Command::SetShuffle { on: true }, 1, 0).unwrap();
        state
            .apply(Command::Enqueue { tracks: (0..20).map(|i| track(&format!("n{i}"), 1)).collect() }, 1, 0)
            .unwrap();
        assert_eq!(state.queue.len(), 23);
        assert_eq!(state.queue[0].track_id, "1", "the playing track is not moved");
        // Not all twenty lined up at the end, as an ordinary enqueue would.
        let tail: Vec<&str> = ids(&state)[3..].to_vec();
        assert!(tail.iter().any(|id| !id.starts_with('n')) || ids(&state)[1..3].iter().any(|id| id.starts_with('n')));
    }

    /// Two reporting peers, 1 and 2, and a queue of two tracks.
    fn room_waiting_for_two() -> RoomState {
        let mut state = RoomState::default();
        state.reporter_joined(1);
        state.reporter_joined(2);
        state
            .apply(
                Command::SetQueue {
                    tracks: vec![track("1", 10_000), track("2", 20_000)],
                    start: 0,
                },
                1,
                1_000,
            )
            .unwrap();
        state
    }

    #[test]
    fn a_new_track_waits_until_everyone_has_it() {
        let mut state = room_waiting_for_two();
        let barrier = state.snapshot().waiting.expect("held at the start");
        assert!(!state.playing, "the clock does not run while anyone is loading");
        // However long the wait, the track has not moved on.
        assert_eq!(state.derived_position_ms(9_000), 0);
        assert!(!state.advance_if_ended(30_000));

        assert!(!state.ready(1, barrier, 5_000), "one of two is not everyone");
        let seq = state.seq;
        assert!(state.ready(2, barrier, 6_000));
        assert!(state.playing);
        assert_eq!(state.snapshot().waiting, None);
        assert_eq!(state.at_server_ms, 6_000 + START_LEAD_MS, "starts a moment ahead");
        assert_eq!(state.derived_position_ms(6_100), 0, "still at the top during the lead");
        assert!(state.seq > seq, "peers must see the start as a newer state");
    }

    #[test]
    fn a_ready_for_an_earlier_track_releases_nothing() {
        let mut state = room_waiting_for_two();
        let first = state.snapshot().waiting.unwrap();
        state.apply(Command::Next, 1, 2_000).unwrap();
        let second = state.snapshot().waiting.unwrap();
        assert_ne!(first, second);
        state.ready(1, first, 3_000);
        state.ready(2, first, 3_000);
        assert!(!state.playing);
        assert_eq!(state.snapshot().waiting, Some(second));
    }

    #[test]
    fn a_peer_that_leaves_is_not_waited_for() {
        let mut state = room_waiting_for_two();
        let barrier = state.snapshot().waiting.unwrap();
        state.ready(1, barrier, 2_000);
        assert!(state.peer_left(2, 3_000));
        assert!(state.playing);
    }

    #[test]
    fn a_slow_peer_is_waited_for_only_so_long() {
        let mut state = room_waiting_for_two();
        assert!(!state.expire_barrier(1_000 + READY_TIMEOUT_MS - 1));
        assert!(state.expire_barrier(1_000 + READY_TIMEOUT_MS));
        assert!(state.playing);
    }

    #[test]
    fn pausing_a_waiting_track_keeps_it_paused_at_the_start() {
        let mut state = room_waiting_for_two();
        let barrier = state.snapshot().waiting.unwrap();
        state.apply(Command::Pause, 1, 2_000).unwrap();
        assert_eq!(state.snapshot().waiting, None);
        // Readiness arriving afterwards must not start it behind the pause.
        assert!(!state.ready(1, barrier, 3_000));
        assert!(!state.ready(2, barrier, 3_000));
        assert!(!state.playing);
        assert_eq!(state.position_ms, 0);
        // And resuming during a wait is no change at all.
        state.apply(Command::Next, 1, 4_000).unwrap();
        assert_eq!(state.apply(Command::Resume, 1, 4_500), Ok(Changed::NOTHING));
    }

    #[test]
    fn a_room_of_older_clients_starts_at_once() {
        let state = room_with_two_tracks(0);
        assert!(state.playing);
        assert_eq!(state.snapshot().waiting, None);
    }

    #[test]
    fn next_at_the_end_is_refused_rather_than_silently_ignored() {
        let mut state = room_with_two_tracks(0);
        state.apply(Command::Next, 1, 1_000).unwrap();
        assert_eq!(state.apply(Command::Next, 1, 2_000), Err("end_of_queue"));
    }

    #[test]
    fn prev_at_the_top_restarts_the_track() {
        let mut state = room_with_two_tracks(0);
        state.apply(Command::Seek { position_ms: 5_000 }, 1, 1_000).unwrap();
        state.apply(Command::Prev, 1, 2_000).unwrap();
        assert_eq!(state.index, 0);
        assert_eq!(state.position_ms, 0);
    }

    #[test]
    fn an_explicit_queue_ends_the_station() {
        let mut state = RoomState::default();
        state
            .apply(
                Command::SetStation {
                    id: Some("wave".into()),
                },
                1,
                0,
            )
            .unwrap();
        assert!(state.station.is_some());
        state
            .apply(
                Command::SetQueue {
                    tracks: vec![track("1", 1_000)],
                    start: 0,
                },
                1,
                0,
            )
            .unwrap();
        assert!(state.station.is_none(), "asking for tracks ends the wave");
    }

    #[test]
    fn a_second_peer_cannot_take_the_station() {
        let mut state = RoomState::default();
        state
            .apply(
                Command::SetStation {
                    id: Some("wave".into()),
                },
                1,
                0,
            )
            .unwrap();
        assert_eq!(
            state.apply(
                Command::SetStation {
                    id: Some("wave".into())
                },
                2,
                0
            ),
            Err("station_taken")
        );
    }

    #[test]
    fn the_owner_may_restate_and_release_its_station() {
        let mut state = RoomState::default();
        let claim = Command::SetStation {
            id: Some("wave".into()),
        };
        state.apply(claim.clone(), 1, 0).unwrap();
        state.apply(claim, 1, 0).unwrap();
        state.apply(Command::SetStation { id: None }, 1, 0).unwrap();
        assert!(state.station.is_none());
    }

    #[test]
    fn releasing_someone_elses_station_does_nothing() {
        let mut state = RoomState::default();
        state
            .apply(
                Command::SetStation {
                    id: Some("wave".into()),
                },
                1,
                0,
            )
            .unwrap();
        assert_eq!(
            state.apply(Command::SetStation { id: None }, 2, 0),
            Ok(Changed::NOTHING)
        );
        assert!(state.station.is_some());
    }

    /// The state a room is left in when its feeder disconnects, and what any peer
    /// may then do about it: the wave is still on, so somebody has to be able to
    /// take over resolving its batches.
    #[test]
    fn a_station_without_a_feeder_is_free_to_take() {
        let mut state = RoomState::default();
        state
            .apply(
                Command::SetStation {
                    id: Some("wave".into()),
                },
                1,
                0,
            )
            .unwrap();
        assert!(!state.snapshot().station_unfed);

        // What the leave path does when the feeder's socket closes.
        state.station = Some(("wave".to_string(), None));
        let snapshot = state.snapshot();
        assert_eq!(snapshot.station.as_deref(), Some("wave"));
        assert!(snapshot.station_unfed, "the room still follows the wave");

        state
            .apply(
                Command::SetStation {
                    id: Some("wave".into()),
                },
                2,
                0,
            )
            .expect("a wave nobody feeds is not taken");
        assert_eq!(state.station, Some(("wave".to_string(), Some(2))));
        assert!(!state.snapshot().station_unfed);
    }

    /// Only whoever actually feeds the wave may switch it off. A peer that has
    /// just been refused the claim also sends `None` on its way out, and that
    /// must not turn the wave off for the room.
    #[test]
    fn a_peer_that_never_fed_the_station_cannot_switch_it_off() {
        let mut state = RoomState {
            station: Some(("wave".to_string(), None)),
            ..RoomState::default()
        };
        assert_eq!(
            state.apply(Command::SetStation { id: None }, 7, 0),
            Ok(Changed::NOTHING)
        );
        assert!(state.station.is_some(), "an unfed wave is still on");
    }

    #[test]
    fn an_empty_room_refuses_what_needs_a_track() {
        let mut state = RoomState::default();
        assert_eq!(state.apply(Command::Next, 1, 0), Err("empty_queue"));
        assert_eq!(state.apply(Command::Prev, 1, 0), Err("empty_queue"));
        assert_eq!(state.apply(Command::Resume, 1, 0), Err("empty_queue"));
        assert_eq!(
            state.apply(Command::Seek { position_ms: 1 }, 1, 0),
            Err("empty_queue")
        );
        assert_eq!(
            state.apply(Command::PlayIndex { index: 0 }, 1, 0),
            Err("no_such_index")
        );
        assert_eq!(
            state.apply(
                Command::SetQueue {
                    tracks: vec![],
                    start: 0
                },
                1,
                0
            ),
            Err("empty_queue")
        );
    }

    #[test]
    fn the_snapshot_carries_the_current_track_and_station() {
        let mut state = room_with_two_tracks(1_000);
        state
            .apply(
                Command::SetStation {
                    id: Some("wave".into()),
                },
                1,
                1_000,
            )
            .unwrap();
        let snapshot = state.snapshot();
        assert_eq!(snapshot.track.unwrap().track_id, "1");
        assert_eq!(snapshot.index, 0);
        assert_eq!(snapshot.station.as_deref(), Some("wave"));
    }

    #[test]
    fn tunnel_credentials_are_scoped_and_expire() {
        let key = "a".repeat(32);
        let id = "b".repeat(32);
        let gate = GuestGate::new(key.clone(), Some(id.clone()), "secret".into(), 2, true);
        assert!(!gate.accepts(&key));
        assert!(gate.accepts(&format!("{key}:secret")));
        assert!(!gate.accepts(&format!("{id}:secret")));
        gate.attempts.lock().unwrap().published = Some(std::time::SystemTime::now());
        assert!(gate.accepts(&format!("{id}:secret")));
        gate.attempts.lock().unwrap().published = Some(std::time::SystemTime::now() - Duration::from_secs(91));
        assert!(!gate.accepts(&format!("{id}:secret")));
        for _ in 0..10 { assert!(!gate.accepts("invalid")); }
        assert!(!gate.accepts(&format!("{key}:secret")));
    }

    #[test]
    fn secret_comparison_accepts_only_the_exact_token() {
        assert!(secret_eq("hunter2", "hunter2"));
        assert!(!secret_eq("hunter2", "hunter3"));
        assert!(!secret_eq("hunter2", "hunter"));
        assert!(!secret_eq("", "x"));
    }

    /// The peer announces a port; the address comes from the socket the relay is
    /// already holding, so a machine with several interfaces never has to guess
    /// which one the room can reach.
    #[test]
    fn an_endpoint_is_the_observed_address_plus_the_announced_port() {
        let seen: SocketAddr = "192.168.1.10:54321".parse().unwrap();
        assert_eq!(endpoint_for(seen, 8788), "http://192.168.1.10:8788");
    }

    /// A URL needs an IPv6 literal in brackets, which is why the whole
    /// `SocketAddr` is formatted rather than the address and port separately.
    #[test]
    fn an_ipv6_endpoint_is_bracketed() {
        let seen: SocketAddr = "[2001:db8::5]:54321".parse().unwrap();
        assert_eq!(endpoint_for(seen, 8788), "http://[2001:db8::5]:8788");
    }

    fn peer_offering(id: u64, tracks: &[&str]) -> Peer {
        let (tx, _rx) = mpsc::unbounded_channel();
        Peer {
            tx,
            share: Some(PeerShare {
                peer: id,
                endpoint: format!("http://10.0.0.{id}:8788"),
                tracks: tracks.iter().map(|t| t.to_string()).collect(),
            }),
            name: String::new(),
        }
    }

    #[test]
    fn only_peers_that_offer_something_appear_in_the_map() {
        let (tx, _rx) = mpsc::unbounded_channel();
        let mut room = Room::default();
        room.peers.insert(1, peer_offering(1, &["10", "11"]));
        room.peers.insert(2, Peer { tx, share: None, name: String::new() });

        let shares = room.shares();
        assert_eq!(shares.len(), 1, "a peer with no cache offers nothing");
        assert_eq!(shares[0].peer, 1);
        assert_eq!(shares[0].tracks, ["10", "11"]);
    }

    /// `HashMap` iteration order varies between runs, so an unordered map would
    /// produce a different frame every time and every peer would read it as a
    /// change.
    #[test]
    fn the_map_is_ordered_by_peer() {
        let mut room = Room::default();
        for id in [7, 2, 5] {
            room.peers.insert(id, peer_offering(id, &["1"]));
        }
        let ids: Vec<u64> = room.shares().into_iter().map(|s| s.peer).collect();
        assert_eq!(ids, [2, 5, 7]);
    }

    #[test]
    fn a_room_with_no_offers_has_an_empty_map() {
        assert!(Room::default().shares().is_empty());
    }

    /// Two searches in a row must produce the same list, so the answer is sorted
    /// rather than left in `HashMap` order.
    #[tokio::test]
    async fn the_discovery_answer_names_rooms_in_order() {
        let rooms = rooms_named(&["кухня", "home", "гараж"]).await;
        let names: Vec<String> = room_list(&rooms)
            .await
            .into_iter()
            .map(|brief| brief.name)
            .collect();
        assert_eq!(names, ["home", "гараж", "кухня"]);
    }

    #[tokio::test]
    async fn the_discovery_answer_counts_listeners() {
        let rooms = rooms_named(&["home"]).await;
        {
            let mut guard = rooms.lock().await;
            let room = guard.get_mut("home").unwrap();
            for id in 1..=3 {
                let (tx, _rx) = mpsc::unbounded_channel();
                room.peers.insert(id, Peer { tx, share: None, name: String::new() });
            }
        }
        let list = room_list(&rooms).await;
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].listeners, 3);
    }

    /// An empty room is still worth naming: its queue is what somebody coming
    /// back would rejoin.
    #[tokio::test]
    async fn a_room_nobody_is_in_is_still_announced() {
        let rooms = rooms_named(&["home"]).await;
        let list = room_list(&rooms).await;
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].listeners, 0);
    }

    /// The whole answer has to fit in one datagram, so the list is capped.
    #[tokio::test]
    async fn the_answer_is_capped() {
        let names: Vec<String> = (0..MAX_ROOMS_IN_REPLY + 10)
            .map(|i| format!("room-{i:03}"))
            .collect();
        let borrowed: Vec<&str> = names.iter().map(String::as_str).collect();
        let rooms = rooms_named(&borrowed).await;
        assert_eq!(room_list(&rooms).await.len(), MAX_ROOMS_IN_REPLY);
    }

    /// A room bound to loopback answers nobody: there is no one out there who
    /// could connect to it anyway, and claiming otherwise would put an
    /// unreachable address in somebody's list.
    #[tokio::test(flavor = "multi_thread")]
    async fn a_loopback_room_is_not_discoverable() {
        let server = bind_with("127.0.0.1:0", "secret", true)
            .await
            .expect("bind");
        assert!(!server.discoverable());
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn discovery_can_be_turned_off() {
        let server = bind_with("127.0.0.1:0", "secret", false)
            .await
            .expect("bind");
        assert!(!server.discoverable());
    }

    /// A room with an admin (peer 1, «admin»), a listener feeding a wave (peer
    /// 2) and one more listener (peer 3).
    fn room_with_a_wave(now: i64) -> RoomState {
        let mut state = room_with_two_tracks(now);
        state.member_joined(1, "admin".into(), Some(true));
        state.member_joined(2, "feeder".into(), Some(true));
        state.member_joined(3, "guest".into(), Some(true));
        state
            .apply(Command::SetStation { id: Some("wave".into()) }, 2, now)
            .unwrap();
        state
    }

    fn action(action: RoomAction) -> Command {
        Command::Room { action }
    }

    #[test]
    fn idle_room_keeps_queue_but_forgets_conversation() {
        let mut room = Room { state: room_with_two_tracks(0), ..Default::default() };
        room.state.member_joined(1, "a".into(), Some(true));
        room.state.apply(action(RoomAction::Chat { text: "hello".into() }), 1, 0).unwrap();
        room.state.member_left(1, 1);
        room.empty_since = Some(std::time::Instant::now() - Duration::from_secs(61));
        room.expire_seats(61_000);
        assert!(room.state.feed.messages.is_empty());
        assert!(room.state.feed.history.is_empty());
        assert!(room.state.authors.iter().all(String::is_empty));
        assert_eq!(ids(&room.state), ["1", "2"]);
    }

    #[test]
    fn shared_list_is_separate_and_starts_with_original_credits() {
        let mut room = room_with_a_wave(0);
        room.members.get_mut(&3).unwrap().name = "Аня".into();
        let add = action(RoomAction::ListAdd { track: track("9", 5000) });
        room.apply(add.clone(), 3, 0).unwrap();
        assert_eq!(room.apply(add, 2, 0), Err("list_duplicate"));
        room.apply(action(RoomAction::ListAdd { track: track("10", 5000) }), 1, 0).unwrap();
        room.apply(action(RoomAction::ListMove { id: 2, up: true }), 3, 0).unwrap();
        assert_eq!(room.apply(action(RoomAction::ListDelete { id: 1 }), 2, 0), Err("not_admin"));
        assert_eq!(ids(&room), ["1", "2"]);
        let play = action(RoomAction::ListPlay { id: 1 });
        assert_eq!(room.apply(play.clone(), 3, 0), Err("locked"));
        room.apply(play, 1, 0).unwrap();
        assert_eq!(ids(&room), ["10", "9"]);
        assert_eq!(room.index, 1);
        assert!(room.station.is_none());
        assert_eq!(room.feed.history[0].name, "Аня");
        room.apply(action(RoomAction::ListDelete { id: 1 }), 3, 0).unwrap();
        assert_eq!(ids(&room), ["10", "9"]);
    }

    #[test]
    fn reconnect_preserves_edit_rights_and_idle_expiry_resets_the_list() {
        let mut room = Room { state: room_with_a_wave(0), ..Default::default() };
        room.state.apply(action(RoomAction::ListAdd { track: track("9", 5000) }), 3, 0).unwrap();
        room.keep_seat(3, 1);
        room.state.member_left(3, 1);
        room.state.member_joined(4, "guest".into(), None);
        room.restore_seat(4, "guest");
        assert_eq!(room.state.room_feed().collection.unwrap().items[0].peer, 4);
        room.state.apply(action(RoomAction::ListDelete { id: 1 }), 4, 2).unwrap();
        room.state.apply(action(RoomAction::ListAdd { track: track("8", 5000) }), 4, 3).unwrap();
        room.state.members.clear();
        room.empty_since = Some(std::time::Instant::now() - Duration::from_secs(61));
        room.expire_seats(61_000);
        let list = room.state.room_feed().collection.unwrap();
        assert!(list.items.is_empty());
        assert_eq!(list.together_ms, 0);
    }

    #[test]
    fn importing_a_playlist_requires_admin_and_current_revision() {
        let mut room = room_with_a_wave(0);
        let import = action(RoomAction::ListReplace {
            title: "Тест".into(), tracks: vec![track("m", 100)], revision: 0,
        });
        assert_eq!(room.apply(import.clone(), 3, 0), Err("not_admin"));
        room.apply(import.clone(), 1, 0).unwrap();
        assert_eq!(room.apply(import, 1, 0), Err("list_changed"));
        assert_eq!(room.room_feed().collection.unwrap().items.len(), 1);
    }

    #[test]
    fn listening_excludes_solo_pause_seek_and_time_after_end() {
        let mut room = room_with_two_tracks(0);
        room.member_joined(1, "one".into(), None);
        room.measure_listening(2000);
        room.member_joined(2, "two".into(), None);
        room.members.get_mut(&2).unwrap().name = "Ира".into();
        room.apply(Command::Pause, 1, 4000).unwrap();
        room.apply(Command::Seek { position_ms: 9000 }, 1, 11000).unwrap();
        room.apply(Command::Resume, 1, 12000).unwrap();
        room.measure_listening(16000);
        let data = room.room_feed().collection.unwrap();
        assert_eq!(data.together_ms, 3000);
        assert_eq!(data.plays, 1);
        assert_eq!(data.artists, [("a".to_string(), 3000)]);
        assert!(data.listeners.contains(&("Ира".to_string(), 3000)));
    }

    #[test]
    fn chat_is_bounded_and_rate_limited() {
        let mut state = room_with_a_wave(0);
        let send = action(RoomAction::Chat { text: " привет ".repeat(100) });
        state.apply(send.clone(), 2, 0).unwrap();
        assert_eq!(state.apply(send.clone(), 2, 10), Err("slow_down"));
        for i in 1..55 {
            state.apply(send.clone(), 2, i * 500).unwrap();
        }
        assert_eq!(state.feed.messages.len(), 50);
        assert_eq!(state.feed.messages[0].text.chars().count(), 300);
        assert_eq!(state.feed.messages[0].id, 6);
    }

    #[test]
    fn votes_rank_suggestions_and_credit_the_listener_after_natural_advance() {
        let mut state = room_with_a_wave(0);
        state.members.get_mut(&3).unwrap().name = "Ника".into();
        state.apply(action(RoomAction::Suggest { track: track("a", 9000) }), 1, 0).unwrap();
        state.apply(action(RoomAction::Suggest { track: track("b", 9000) }), 3, 0).unwrap();
        let vote = action(RoomAction::Support { id: 2, on: true });
        state.apply(vote.clone(), 2, 0).unwrap();
        state.apply(vote, 2, 0).unwrap();
        assert_eq!(state.feed.suggestions[0].votes, [3, 2]);
        assert!(state.advance_if_ended(10000));
        assert_eq!(ids(&state), ["1", "b", "2"]);
        assert_eq!(state.feed.history[0].name, "Ника");
        assert_eq!(state.feed.suggestions.len(), 1);
        state.apply(Command::Next, 2, 11000).unwrap();
        assert_eq!(ids(&state), ["1", "b", "a", "2"]);
        assert!(state.feed.suggestions.is_empty());
    }

    #[test]
    fn locked_playback_is_checked_on_the_relay() {
        let mut state = room_with_a_wave(0);
        let lock = action(RoomAction::Lock { on: true });
        assert_eq!(state.apply(lock.clone(), 2, 0), Err("not_admin"));
        state.apply(lock, 1, 0).unwrap();
        for cmd in [Command::Next, Command::Pause, Command::Seek { position_ms: 10 },
            Command::SetQueue { tracks: vec![track("other", 100)], start: 0 },
            Command::VoteSkip { round: state.round, vote: true }] {
            assert_eq!(state.apply(cmd, 3, 0), Err("locked"));
        }
        state.apply(action(RoomAction::Suggest { track: track("x", 3000) }), 3, 0).unwrap();
        assert_eq!(state.apply(action(RoomAction::Accept { id: 1 }), 3, 0), Err("not_admin"));
        state.apply(Command::Next, 1, 0).unwrap();
        assert_eq!(ids(&state), ["1", "2"]);
        state.apply(action(RoomAction::Accept { id: 1 }), 1, 0).unwrap();
        assert_eq!(state.queue[state.index].track_id, "x");
    }

    #[test]
    fn returning_listener_gets_their_vote_back_only_in_the_same_round() {
        let mut room = Room { state: room_with_a_wave(0), ..Default::default() };
        let round = room.state.round;
        room.state.apply(action(RoomAction::Like { round, on: true }), 3, 0).unwrap();
        room.state.apply(Command::VoteSkip { round, vote: true }, 3, 0).unwrap();
        room.keep_seat(3, 1);
        room.state.member_left(3, 1);
        room.state.member_joined(4, "guest".into(), Some(true));
        room.restore_seat(4, "guest");
        assert!(room.state.members[&4].social.vote);
        assert!(room.state.members[&4].social.liked);
        room.keep_seat(4, 2);
        room.state.member_left(4, 2);
        room.state.apply(Command::Next, 1, 3).unwrap();
        room.state.member_joined(5, "guest".into(), Some(true));
        room.restore_seat(5, "guest");
        assert!(!room.state.members[&5].social.vote);
        assert!(!room.state.members[&5].social.liked);
        room.keep_seat(5, 5);
        room.expire_seats(60_005);
        assert!(room.returning.is_empty());
    }

    #[test]
    fn only_admin_can_remove_a_peer_and_their_reconnect_is_declined() {
        let mut room = Room { state: room_with_a_wave(0), ..Default::default() };
        let (tx, mut rx) = tokio::sync::oneshot::channel();
        room.disconnect.insert(3, tx);
        assert!(!room.remove_listener(2, 3, 0));
        assert!(!room.remove_listener(1, 1, 0));
        assert!(room.remove_listener(1, 3, 0));
        assert!(rx.try_recv().is_ok());
        assert!(room.removed.contains_key("guest"));
        room.expire_seats(60_000);
        assert!(room.removed.is_empty());
    }

    #[test]
    fn votes_and_reactions_belong_to_one_play_only() {
        let mut room = room_with_a_wave(0);
        let round = room.round;
        let vote = Command::VoteSkip { round, vote: true };
        room.apply(Command::React { round, reaction: Some(ymsync_proto::message::Reaction::Fire) }, 1, 0).unwrap();
        room.apply(vote.clone(), 1, 0).unwrap();
        room.apply(vote.clone(), 1, 0).unwrap();
        room.apply(Command::VoteSkip { round, vote: false }, 1, 0).unwrap();
        room.apply(vote.clone(), 2, 0).unwrap();
        assert_eq!(room.index, 0);
        room.apply(vote.clone(), 3, 0).unwrap();
        assert_eq!(room.index, 1);
        assert_eq!(room.apply(vote, 1, 0), Ok(Changed::NOTHING));
        assert!(room.members.values().all(|m| !m.social.vote && m.social.reaction.is_none()));
    }

    #[test]
    fn mix_only_rotates_between_volunteers() {
        let mut room = room_with_a_wave(0);
        room.member_joined(4, "free".into(), Some(false));
        let join = Command::JoinMix { join: true };
        assert_eq!(room.apply(join.clone(), 4, 0), Err("no_plus"));
        for id in [2,3] {
            room.apply(join.clone(), id, 0).unwrap();
        }
        room.apply(Command::Next, 1, 0).unwrap();
        let pick = Command::WavePick { track: track("3", 1000) };
        assert_eq!(room.apply(pick.clone(), 1, 0), Err("station_owned"));
        room.apply(pick.clone(), 2, 0).unwrap();
        assert_eq!(room.feeder(), Some(3));
        room.apply(Command::Next, 1, 0).unwrap();
        room.apply(pick, 3, 0).unwrap();
        assert_eq!(room.feeder(), Some(2));
        room.apply(Command::JoinMix { join: false }, 2, 0).unwrap();
        assert_eq!(room.feeder(), Some(3));
        assert_eq!(room.next_picker(3), None);
    }

    #[test]
    fn whoever_opens_the_room_runs_it() {
        let mut state = RoomState::default();
        // A client too old to say who it is cannot be admin; the first that can is.
        state.member_joined(7, String::new(), None);
        state.member_joined(8, "first".into(), None);
        state.member_joined(9, "second".into(), None);
        assert!(!state.is_admin(7));
        assert!(state.is_admin(8));
        assert!(!state.is_admin(9));
    }

    #[test]
    fn the_admin_is_still_the_admin_after_reconnecting() {
        let mut state = RoomState::default();
        state.member_joined(1, "a".into(), None);
        state.member_joined(2, "b".into(), None);
        state.member_left(1, 1_000);
        state.member_joined(5, "a".into(), None);
        assert!(state.is_admin(5));
        assert!(!state.expire_admin(1_000 + ADMIN_GRACE_MS * 2), "back in time: nothing passes on");
    }

    #[test]
    fn an_admin_who_does_not_come_back_hands_the_room_on() {
        let mut state = RoomState::default();
        state.member_joined(1, "a".into(), None);
        state.member_joined(2, "b".into(), None);
        state.member_joined(3, "c".into(), None);
        state.member_left(1, 1_000);
        assert!(!state.expire_admin(1_000 + ADMIN_GRACE_MS - 1));
        assert!(state.expire_admin(1_000 + ADMIN_GRACE_MS));
        assert!(state.is_admin(2), "the one here longest");
    }

    #[test]
    fn the_admin_switches_off_a_wave_somebody_else_feeds() {
        let mut state = room_with_a_wave(1_000);
        assert_eq!(
            state.apply(Command::SetStation { id: None }, 3, 2_000),
            Ok(Changed::NOTHING),
            "a listener cannot"
        );
        assert!(state.station.is_some());
        assert_eq!(state.apply(Command::SetStation { id: None }, 1, 2_000), Ok(Changed::STATION));
        assert!(state.station.is_none());
        assert_eq!(state.queue.len(), 2, "what was queued still plays");
    }

    #[test]
    fn the_admin_hands_the_wave_to_somebody_else() {
        let mut state = room_with_a_wave(1_000);
        assert_eq!(state.apply(Command::HandStation { to: 1 }, 3, 2_000), Err("not_admin"));
        assert_eq!(state.apply(Command::HandStation { to: 3 }, 1, 2_000), Ok(Changed::STATION));
        assert_eq!(state.feeder(), Some(3));
        assert_eq!(state.station.as_ref().map(|(id, _)| id.as_str()), Some("wave"), "the same wave");
        // The new feeder's account picks for the room now, so the queue is theirs.
        assert_eq!(
            state.apply(Command::Enqueue { tracks: vec![track("9", 1_000)] }, 2, 3_000),
            Err("station_owned")
        );
        assert!(state.apply(Command::Enqueue { tracks: vec![track("9", 1_000)] }, 3, 3_000).is_ok());
    }

    #[test]
    fn the_feeder_may_hand_its_own_wave_on() {
        let mut state = room_with_a_wave(1_000);
        assert_eq!(state.apply(Command::HandStation { to: 3 }, 2, 2_000), Ok(Changed::STATION));
        assert_eq!(state.feeder(), Some(3));
    }

    #[test]
    fn a_wave_cannot_go_to_somebody_without_plus() {
        let mut state = room_with_a_wave(1_000);
        state.member_joined(4, "free".into(), Some(false));
        assert_eq!(state.apply(Command::HandStation { to: 4 }, 1, 2_000), Err("no_plus"));
        assert_eq!(state.apply(Command::HandStation { to: 99 }, 1, 2_000), Err("no_such_peer"));
        assert_eq!(state.feeder(), Some(2));
    }

    #[test]
    fn a_listener_without_plus_cannot_start_a_wave() {
        let mut state = room_with_two_tracks(1_000);
        state.member_joined(4, "free".into(), Some(false));
        assert_eq!(
            state.apply(Command::SetStation { id: Some("wave".into()) }, 4, 2_000),
            Err("needs_plus")
        );
        // Listening along is everything else: pause, skip, seek.
        assert!(state.apply(Command::Pause, 4, 2_000).is_ok());
    }

    #[test]
    fn the_admin_may_reshape_a_wave_that_is_not_theirs() {
        let mut state = room_with_a_wave(1_000);
        assert!(state.apply(Command::PlayIndex { index: 1 }, 1, 2_000).is_ok());
        assert_eq!(state.apply(Command::PlayIndex { index: 0 }, 3, 2_000), Err("station_owned"));
    }

    #[test]
    fn the_admin_passes_the_role_on() {
        let mut state = room_with_a_wave(1_000);
        assert_eq!(state.apply(Command::SetAdmin { peer: 3 }, 2, 2_000), Err("not_admin"));
        let seq = state.seq;
        assert_eq!(state.apply(Command::SetAdmin { peer: 3 }, 1, 2_000), Ok(Changed::ROSTER));
        assert!(state.is_admin(3));
        assert!(!state.is_admin(1));
        assert_eq!(state.seq, seq, "the playhead did not move");
    }

    #[test]
    fn the_room_list_says_who_is_listening_to_what() {
        let mut room = Room::default();
        room.state = room_with_two_tracks(1_000);
        let (tx, _rx) = mpsc::unbounded_channel();
        room.peers.insert(
            1,
            Peer {
                tx,
                share: None,
                name: "Рома".into(),
            },
        );
        let listing = room.listing("дом");
        assert_eq!(listing.name, "дом");
        assert_eq!(listing.listeners, ["Рома"]);
        assert_eq!(listing.track.as_deref(), Some("a — t1"));
        assert!(listing.playing);
        assert!(!listing.wave);
    }
}
