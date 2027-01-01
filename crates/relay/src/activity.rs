use super::*;
use ymsync_proto::message::{ChatLine, Played, Suggestion};

impl RoomState {
    pub(super) fn sender_name(&self, id: u64) -> String {
        self.members
            .get(&id)
            .map(|m| m.name.clone())
            .filter(|n| !n.is_empty())
            .unwrap_or_else(|| "Слушатель".into())
    }

    pub(super) fn remember_track(&mut self, index: usize) {
        if let Some(track) = self.queue.get(index) {
            self.feed.history.insert(
                0,
                Played {
                    round: self.round,
                    title: track.title.chars().take(150).collect(),
                    artist: track.artist.chars().take(150).collect(),
                    name: self.authors.get(index).cloned().unwrap_or_default(),
                    likes: vec![],
                },
            );
            self.feed.history.truncate(30);
        }
    }

    pub(super) fn rank(&mut self) {
        self.feed
            .suggestions
            .sort_by_key(|s| (std::cmp::Reverse(s.votes.len()), s.id));
    }

    fn insert_pick(&mut self, position: usize) -> Result<usize, &'static str> {
        if self.queue.len() >= MAX_QUEUE {
            return Err("queue_too_long");
        }
        let pick = self.feed.suggestions.remove(position);
        let at = (self.index + 1).min(self.queue.len());
        self.queue.insert(at, pick.track);
        self.authors.insert(at, pick.name);
        self.queue_revision += 1;
        Ok(at)
    }

    pub(super) fn promote_winner(&mut self) -> bool {
        !self.feed.locked && !self.feed.suggestions.is_empty() && self.insert_pick(0).is_ok()
    }

    pub(super) fn room_action(
        &mut self,
        action: RoomAction,
        from: u64,
        now: i64,
    ) -> Result<Changed, &'static str> {
        let admin = self.is_admin(from);
        let name = self.sender_name(from);
        let me = self.members.get_mut(&from).ok_or("no_such_peer")?;
        match action {
            action @ (RoomAction::ListAdd { .. }
            | RoomAction::ListMove { .. }
            | RoomAction::ListDelete { .. }
            | RoomAction::ListReplace { .. }
            | RoomAction::ListRename { .. }
            | RoomAction::ListPlay { .. }) => {
                return self.edit_collection(action, from, now);
            }
            RoomAction::Chat { text } => {
                let text: String = text
                    .trim()
                    .chars()
                    .filter(|c| !c.is_control())
                    .take(300)
                    .collect();
                if text.is_empty() {
                    return Ok(Changed::NOTHING);
                }
                if me.last_chat.is_some_and(|last| now - last < 400) {
                    return Err("slow_down");
                }
                me.last_chat = Some(now);
                self.activity_id += 1;
                self.feed.messages.push(ChatLine {
                    id: self.activity_id,
                    name,
                    peer: from,
                    text,
                    at: now,
                });
                if self.feed.messages.len() > 50 {
                    self.feed.messages.remove(0);
                }
            }
            RoomAction::Suggest { track } => {
                if self.feed.suggestions.len() >= 20 {
                    return Err("full_picks");
                }
                if track.track_id.is_empty()
                    || track.track_id.len() > 64
                    || track.duration_ms == 0
                    || serde_json::to_vec(&track).map_or(true, |s| s.len() > 4096)
                {
                    return Err("bad_track");
                }
                if self
                    .feed
                    .suggestions
                    .iter()
                    .any(|s| s.track.track_id == track.track_id)
                {
                    return Err("already_suggested");
                }
                self.activity_id += 1;
                self.feed.suggestions.push(Suggestion {
                    id: self.activity_id,
                    name,
                    track,
                    votes: vec![from],
                });
                self.rank();
            }
            RoomAction::Support { id, on } => {
                let pick = self
                    .feed
                    .suggestions
                    .iter_mut()
                    .find(|p| p.id == id)
                    .ok_or("gone")?;
                if pick.votes.contains(&from) == on {
                    return Ok(Changed::NOTHING);
                }
                if on {
                    pick.votes.push(from);
                } else {
                    pick.votes.retain(|p| *p != from);
                }
                self.rank();
            }
            RoomAction::Accept { id } => {
                if !admin {
                    return Err("not_admin");
                }
                let pos = self
                    .feed
                    .suggestions
                    .iter()
                    .position(|p| p.id == id)
                    .ok_or("gone")?;
                let at = self.insert_pick(pos)?;
                self.start_at(at, now);
                return Ok(Changed {
                    queue: true,
                    ..Changed::STATION
                });
            }
            RoomAction::Dismiss { id } => {
                if !admin {
                    return Err("not_admin");
                }
                self.feed.suggestions.retain(|s| s.id != id);
            }
            RoomAction::Like { round, on } => {
                if round != self.round || self.queue.is_empty() || me.social.liked == on {
                    return Ok(Changed::NOTHING);
                }
                me.social.liked = on;
                let likes: Vec<_> = self
                    .members
                    .iter()
                    .filter(|(_, m)| m.social.liked)
                    .map(|(&id, _)| self.sender_name(id))
                    .collect();
                if let Some(last) = self.feed.history.first_mut() {
                    last.likes = likes;
                }
            }
            RoomAction::Lock { on } => {
                if !admin {
                    return Err("not_admin");
                }
                if on {
                    for m in self.members.values_mut() {
                        m.social.vote = false;
                    }
                }
                self.feed.locked = on;
            }
            // Removal also closes the socket, so the room handles it outside this state machine.
            RoomAction::Remove { .. } => return Err("not_admin"),
        }
        Ok(Changed::ROSTER)
    }
}

impl Room {
    pub(super) fn remove_listener(&mut self, admin: u64, peer: u64, now: i64) -> bool {
        if admin == peer || !self.state.is_admin(admin) {
            return false;
        }
        let Some(close) = self.disconnect.remove(&peer) else {
            return false;
        };
        let key = &self.state.members[&peer].client_id;
        if !key.is_empty() {
            self.returning.remove(key);
            self.removed.insert(key.clone(), now + 60_000);
        }
        self.tell(
            peer,
            &ServerMsg::Error {
                code: "removed".into(),
                message: "Ведущий исключил вас из комнаты".into(),
            },
        );
        let _ = close.send(());
        true
    }

    pub(super) fn expire_seats(&mut self, now: i64) {
        // The relay can retain a playback queue for hours. Don't keep the
        // conversations and names with it after the reconnect window.
        if self
            .empty_since
            .is_some_and(|t| t.elapsed() >= Duration::from_secs(60))
            && (self.state.feed.collection.is_some()
                || !self.state.feed.messages.is_empty()
                || !self.state.feed.history.is_empty()
                || !self.state.feed.suggestions.is_empty()
                || self.state.feed.locked)
        {
            self.state.feed = RoomFeed::default();
            self.state.listening = Default::default();
            self.state.authors.fill(String::new());
            self.returning.clear();
        }
        self.removed.retain(|_, until| *until > now);
        self.returning.retain(|_, seat| seat.until > now);
    }

    pub(super) fn keep_seat(&mut self, id: u64, now: i64) {
        let Some(member) = self.state.members.get(&id) else {
            return;
        };
        if member.client_id.is_empty() || self.returning.len() >= 128 {
            return;
        }
        let votes = self
            .state
            .feed
            .suggestions
            .iter()
            .filter(|s| s.votes.contains(&id))
            .map(|s| s.id)
            .collect();
        self.returning.insert(
            member.client_id.clone(),
            ReturnSeat {
                prior_peer: id,
                until: now + 60_000,
                social: Social {
                    round: self.state.round,
                    ..member.social
                },
                votes,
                station: self.state.station.as_ref().map(|s| s.0.clone()),
                generation: self.state.wave_generation,
                led: self.state.feeder() == Some(id),
            },
        );
    }

    pub(super) fn restore_seat(&mut self, id: u64, key: &str) -> Option<String> {
        let seat = self.returning.remove(key)?;
        let member = self.state.members.get_mut(&id)?;
        if seat.social.round == self.state.round {
            member.social = seat.social;
        }
        member.social.mix = seat.social.mix
            && member.plus != Some(false)
            && self.state.station.is_some()
            && self.state.wave_generation == seat.generation;
        if self.state.feed.locked {
            member.social.vote = false;
        }
        if let Some(list) = &mut self.state.feed.collection {
            for item in &mut list.items {
                if item.peer == seat.prior_peer {
                    item.peer = id;
                }
            }
        }
        for suggestion in &mut self.state.feed.suggestions {
            if seat.votes.contains(&suggestion.id) {
                suggestion.votes.push(id);
            }
        }
        let eligible = member.plus != Some(false);
        self.state.rank();
        if eligible
            && seat.led
            && self.state.wave_generation == seat.generation
            && let Some((station, owner)) = &mut self.state.station
            && owner.is_none()
            && seat.station.as_ref() == Some(station)
        {
            *owner = Some(id);
            self.state.seq += 1;
            return Some(station.clone());
        }
        None
    }
}
