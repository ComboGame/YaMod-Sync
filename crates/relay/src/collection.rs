use super::*;
use ymsync_proto::message::ListItem;

#[derive(Default)]
pub(super) struct Listening {
    pub(super) pending: bool,
    last: Option<i64>,
    round: Option<u64>,
    artists: HashMap<String, u64>,
    listeners: HashMap<String, u64>,
}

fn accrue(totals: &mut HashMap<String, u64>, label: String, delta: u64) {
    if !label.is_empty() && (totals.len() < 1024 || totals.contains_key(&label)) {
        *totals.entry(label).or_default() += delta;
    }
}

fn top(totals: &HashMap<String, u64>, count: usize) -> Vec<(String, u64)> {
    let mut ranked: Vec<_> = totals.iter().collect();
    ranked.sort_unstable_by(|(a, x), (b, y)| y.cmp(x).then(a.cmp(b)));
    ranked
        .into_iter()
        .take(count)
        .map(|(k, v)| (k.clone(), *v))
        .collect()
}

fn validate(track: &TrackRef) -> Result<(), &'static str> {
    if track.track_id.trim().is_empty()
        || track.track_id.len() > 64
        || track.duration_ms == 0
        || serde_json::to_vec(track).map_or(true, |s| s.len() > 2048)
    {
        return Err("bad_track");
    }
    Ok(())
}

fn title(value: String) -> Result<String, &'static str> {
    let name: String = value
        .trim()
        .chars()
        .filter(|c| !c.is_control())
        .take(48)
        .collect();
    if name.is_empty() {
        return Err("list_title");
    }
    Ok(name)
}

impl RoomState {
    pub(super) fn room_feed(&self) -> RoomFeed {
        let mut feed = self.feed.clone();
        let data = feed.collection.get_or_insert_default();
        data.artists = top(&self.listening.artists, 5);
        data.listeners = top(&self.listening.listeners, 12);
        feed
    }

    // Sample immediately before membership or playhead changes. Count elapsed
    // wall time within the playing portion, never the distance of a seek.
    pub(super) fn measure_listening(&mut self, now: i64) {
        let Some(last) = self.listening.last.replace(now) else {
            return;
        };
        if !self.playing || self.members.len() < 2 {
            return;
        }
        let Some(track) = self.queue.get(self.index) else {
            return;
        };
        let left = track.duration_ms.saturating_sub(self.position_ms);
        let until = self
            .at_server_ms
            .saturating_add(i64::try_from(left).unwrap_or(i64::MAX));
        let elapsed = now.min(until).saturating_sub(last.max(self.at_server_ms));
        if elapsed <= 0 {
            return;
        }
        let delta = elapsed as u64;
        let data = self.feed.collection.get_or_insert_default();
        let prior = data.together_ms;
        data.together_ms += delta;
        let first = self.listening.round != Some(self.round);
        if first {
            data.plays += 1;
            self.listening.round = Some(self.round);
        }
        let publish = first || prior / 10000 != data.together_ms / 10000;
        accrue(
            &mut self.listening.artists,
            track.artist.chars().take(100).collect(),
            delta,
        );
        let names: HashSet<_> = self
            .members
            .keys()
            .map(|&id| self.sender_name(id))
            .collect();
        for name in names {
            accrue(&mut self.listening.listeners, name, delta);
        }
        self.listening.pending |= publish;
    }

    pub(super) fn edit_collection(
        &mut self,
        action: RoomAction,
        from: u64,
        now: i64,
    ) -> Result<Changed, &'static str> {
        let admin = self.is_admin(from);
        let name = self.sender_name(from);
        let blocked = self.feed.locked || self.feeder().is_some_and(|id| id != from);
        let list = self.feed.collection.get_or_insert_default();
        let items = &mut list.items;
        match action {
            RoomAction::ListAdd { track } => {
                validate(&track)?;
                if items.len() >= 60 {
                    return Err("list_full");
                }
                if items.iter().any(|t| t.track.track_id == track.track_id) {
                    return Err("list_duplicate");
                }
                self.activity_id += 1;
                items.push(ListItem {
                    id: self.activity_id,
                    peer: from,
                    name,
                    track,
                });
            }
            RoomAction::ListMove { id, up } => {
                let i = items
                    .iter()
                    .position(|t| t.id == id)
                    .ok_or("list_changed")?;
                let j = if up {
                    i.saturating_sub(1)
                } else {
                    (i + 1).min(items.len() - 1)
                };
                if i == j {
                    return Ok(Changed::NOTHING);
                }
                items.swap(i, j);
            }
            RoomAction::ListDelete { id } => {
                let i = items
                    .iter()
                    .position(|t| t.id == id)
                    .ok_or("list_changed")?;
                if !admin && items[i].peer != from {
                    return Err("not_admin");
                }
                items.remove(i);
            }
            RoomAction::ListReplace {
                title: value,
                tracks,
                revision,
            } => {
                if !admin {
                    return Err("not_admin");
                }
                if list.revision != revision {
                    return Err("list_changed");
                }
                if tracks.len() > 60 {
                    return Err("list_full");
                }
                let mut ids = HashSet::new();
                for track in &tracks {
                    validate(track)?;
                    if !ids.insert(&track.track_id) {
                        return Err("list_duplicate");
                    }
                }
                list.title = title(value)?;
                *items = tracks
                    .into_iter()
                    .map(|track| {
                        self.activity_id += 1;
                        ListItem {
                            id: self.activity_id,
                            peer: from,
                            name: name.clone(),
                            track,
                        }
                    })
                    .collect();
            }
            RoomAction::ListRename { title: value } => {
                if !admin {
                    return Err("not_admin");
                }
                list.title = title(value)?;
            }
            RoomAction::ListPlay { id } => {
                if blocked && !admin {
                    return Err("locked");
                }
                let i = items
                    .iter()
                    .position(|t| t.id == id)
                    .ok_or("list_changed")?;
                self.authors = items.iter().map(|i| i.name.clone()).collect();
                self.queue = items.iter().map(|i| i.track.clone()).collect();
                self.queue_revision += 1;
                self.station = None;
                self.clear_mix();
                self.start_at(i, now);
                return Ok(Changed {
                    queue: true,
                    ..Changed::STATION
                });
            }
            _ => unreachable!(),
        }
        list.revision += 1;
        Ok(Changed::ROSTER)
    }
}
