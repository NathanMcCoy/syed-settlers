// The engine as WebAssembly, for the server and the page (site/js/engine.js wraps this). Text goes in
// and out through the module's memory:
//   alloc(n) -> where to write n bytes;  free(where, n) when done with them
//   out() -> where the last answer is (its length is what the call returned)
//   island(where, n) -> the answer's length. The input is "<seed>\n<settings text>" (settings.rs);
//     the answer is the island as JSON (island.rs to_json), or "error <why>"
//   settings_table() -> the answer's length: every setting as JSON (Settings::table_json)
//   source_hash() -> the answer's length: the source's fingerprint (build.rs)
// Games live in the module's memory, by number:
//   game_new(where, n) -> the answer's length. Input "<seed>\n<players>\n<settings text>"; answer the
//     game's number, or "error <why>". The seed makes the island and the dice.
//   game_board(id) -> length: what never changes (protocol.rs board_json)
//   game_view(id, seat) -> length: the game as that seat sees it (255: a watcher)
//   game_act(id, seat, where, n) -> length: a move as text (protocol.rs) by that seat; "ok" or "error <why>"
//   game_moves(id) -> length: every move so far, one "<seat> <move>" a line (how a saved game is kept)
//   game_restore(where, n) -> length: game_new's input, a line "--", then game_moves' lines: the same game
//     rebuilt move by move; answers its number, or "error <why>" (a move the rules no longer allow)
//   game_bot(id) -> length: the bot for the seat to act makes its move; answers the move's text
//   game_bot_answer(id, seat) -> length: that seat's bot answers an open offer ("answer S yes|no"), or "none"
//   game_set_bot(id, seat, level) -> length: how well that seat's bot plays: 0 Easy, 1 Normal (as it
//     starts), 2 Hard; "ok" or "error <why>"
//   game_free(id): forget the game
// Opening practice (practice.rs), for the seat to act in setup:
//   game_tryout(id, from, games, where, n) -> length: the move as text, tried in games number `from` on:
//     how many of them the seat won. The game itself doesn't change.
//   game_setup_bot(id) -> length: the seat to act places a Hut or Path as a varied, sensible opponent;
//     the move's text
//   game_spots(id) -> length: its choices and the facts about them, as JSON
use crate::bot::Greedy;
use crate::game::{Action, Game, Phase};
use crate::island::{Island, generate};
use crate::practice::{paths_json, setup_move, spots_json, tryout};
use crate::protocol::{action_text, board_json, parse_action, view_json};
use crate::rng::Rng;
use crate::settings::Settings;
use std::cell::RefCell;

struct Live {
    island: Island,
    game: Game,
    bots: Vec<Greedy>,
    // How the game started and every move since: enough to rebuild it exactly (Game::replay), for
    // saved games and the post-game review later
    seed: u32,
    moves: Vec<(u8, Action)>,
}

thread_local! {
    static OUT: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
    static GAMES: RefCell<Vec<Option<Box<Live>>>> = const { RefCell::new(Vec::new()) };
}

fn text<'a>(p: *const u8, n: usize) -> Result<&'a str, String> {
    let bytes = unsafe { std::slice::from_raw_parts(p, n) };
    std::str::from_utf8(bytes).map_err(|_| "the input isn't UTF-8".to_string())
}

// The game is taken out of the list while `f` works on it. WebAssembly can't clean up after a panic, so
// if a bug in the rules panicked with the list borrowed, every other game would be locked out too. This
// way only the game that panicked is lost ("no game N").
fn with_game<T>(id: u32, f: impl FnOnce(&mut Live) -> T) -> Result<T, String> {
    let mut live = GAMES.with(|g| g.borrow_mut().get_mut(id as usize).and_then(Option::take)).ok_or_else(|| format!("no game {id}"))?;
    let result = f(&mut live);
    GAMES.with(|g| g.borrow_mut()[id as usize] = Some(live));
    Ok(result)
}

fn answer_result(r: Result<String, String>) -> usize {
    answer(r.unwrap_or_else(|why| format!("error {why}")))
}

/// # Safety
/// `p` must point to `n` bytes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn game_new(p: *const u8, n: usize) -> usize {
    answer_result((|| {
        let live = start(text(p, n)?)?;
        GAMES.with(|g| {
            let mut g = g.borrow_mut();
            g.push(Some(Box::new(live)));
            Ok((g.len() - 1).to_string())
        })
    })())
}

// A new game from "<seed>\n<players>\n<settings text>" (game_new's input)
fn start(input: &str) -> Result<Live, String> {
    let mut parts = input.splitn(3, '\n');
    let seed = parts.next().unwrap_or("");
    let players: usize = parts.next().and_then(|x| x.trim().parse().ok()).ok_or("expected the number of players")?;
    // That many players' defaults (5-6: the large island), then the game's own settings
    let settings = Settings::parse_for(parts.next().unwrap_or(""), players)?;
    if players < settings.players_min as usize || players > settings.players_max as usize {
        return Err(format!("{players} players isn't allowed ({}-{})", settings.players_min, settings.players_max));
    }
    let island = generate(&settings, seed)?;
    let mut dice = Rng::from_text(&format!("dice:{seed}"));
    let seed = dice.next_u32();
    let game = Game::new(&island, &settings, players, seed);
    let bots = (0..players).map(|_| Greedy::new(dice.next_u32())).collect();
    Ok(Live { island, game, bots, seed, moves: Vec::new() })
}

/// # Safety
/// `p` must point to `n` bytes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn game_restore(p: *const u8, n: usize) -> usize {
    answer_result((|| {
        let input = text(p, n)?;
        let (head, moves) = input.split_once("\n--\n").map_or((input, ""), |(h, m)| (h, m));
        let mut live = start(head)?;
        for (i, line) in moves.lines().filter(|l| !l.trim().is_empty()).enumerate() {
            let (seat, text) = line.split_once(' ').ok_or_else(|| format!("move {}: expected \"<seat> <move>\"", i + 1))?;
            let seat: u8 = seat.parse().map_err(|_| format!("move {}: bad seat", i + 1))?;
            let a = parse_action(text)?;
            // People's moves were checked (game_act); a bot's was picked from the legal list and
            // applied unchecked (game_bot), so it's replayed the same way
            if live.game.apply_as(seat, a).is_err() {
                let mut list = Vec::new();
                live.game.legal(&mut list);
                if live.game.to_act() != seat || !list.contains(&a) {
                    return Err(format!("move {} ({text} by seat {seat}) isn't allowed any more", i + 1));
                }
                live.game.apply_unchecked(a);
            }
            live.moves.push((seat, a));
        }
        GAMES.with(|g| {
            let mut g = g.borrow_mut();
            g.push(Some(Box::new(live)));
            Ok((g.len() - 1).to_string())
        })
    })())
}

#[unsafe(no_mangle)]
pub extern "C" fn game_moves(id: u32) -> usize {
    answer_result(with_game(id, |l| l.moves.iter().map(|&(s, a)| format!("{s} {}\n", action_text(a))).collect::<String>()))
}

#[unsafe(no_mangle)]
pub extern "C" fn game_board(id: u32) -> usize {
    answer_result(with_game(id, |l| board_json(&l.island, &l.game)))
}

#[unsafe(no_mangle)]
pub extern "C" fn game_view(id: u32, seat: u32) -> usize {
    answer_result(with_game(id, |l| view_json(&l.game, seat.min(255) as u8)))
}

/// # Safety
/// `p` must point to `n` bytes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn game_act(id: u32, seat: u32, p: *const u8, n: usize) -> usize {
    answer_result((|| {
        let action = parse_action(text(p, n)?)?;
        with_game(id, |l| {
            let seat = seat.min(255) as u8;
            // Answers and counter-offers come from players offered a trade, on someone else's turn
            let answering = matches!(action, crate::game::Action::Answer(s, _) | crate::game::Action::Counter { seat: s, .. } if s == seat);
            if l.game.to_act() != seat && !answering {
                return Err("it isn't your move".to_string());
            }
            l.game.apply_as(seat, action)?;
            l.moves.push((seat, action));
            Ok("ok".to_string())
        })?
    })())
}

#[unsafe(no_mangle)]
pub extern "C" fn game_set_bot(id: u32, seat: u32, level: u32) -> usize {
    answer_result(with_game(id, |l| {
        let seed = l.seed ^ (seat + 1).wrapping_mul(0x9E3779B9);
        let bot = match level {
            0 => Greedy::easy(seed),
            1 => Greedy::new(seed),
            2 => Greedy::hard(seed),
            _ => return Err(format!("no bot level {level} (0-2)")),
        };
        *l.bots.get_mut(seat as usize).ok_or(format!("no seat {seat}"))? = bot;
        Ok("ok".to_string())
    }).and_then(|r| r))
}

#[unsafe(no_mangle)]
pub extern "C" fn game_bot(id: u32) -> usize {
    answer_result(with_game(id, |l| {
        if l.game.over() {
            return Err("the game is over".to_string());
        }
        let mut list = Vec::new();
        l.game.legal(&mut list);
        let seat = l.game.to_act() as usize;
        let a = l.bots[seat].choose(&l.game, &list);
        l.game.apply_unchecked(a);
        l.moves.push((seat as u8, a));
        Ok(action_text(a))
    }).and_then(|r| r))
}

// The bot in `seat` answers the open offer made to it; answers the move's text, or "none" when it
// has nothing to answer
#[unsafe(no_mangle)]
pub extern "C" fn game_bot_answer(id: u32, seat: u32) -> usize {
    answer_result(with_game(id, |l| {
        let seat = seat.min(255) as u8;
        let mut list = Vec::new();
        l.game.legal_for(seat, &mut list);
        if !list.iter().any(|a| matches!(a, crate::game::Action::Answer(..))) {
            return Ok("none".to_string());
        }
        let yes = l.bots[seat as usize].answer(&l.game, seat) && list.contains(&crate::game::Action::Answer(seat, true));
        let a = Action::Answer(seat, yes);
        l.game.apply_as(seat, a)?;
        l.moves.push((seat, a));
        Ok(action_text(a))
    }).and_then(|r| r))
}

/// # Safety
/// `p` must point to `n` bytes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn game_tryout(id: u32, from: u32, games: u32, p: *const u8, n: usize) -> usize {
    answer_result((|| {
        let action = parse_action(text(p, n)?)?;
        with_game(id, |l| {
            if l.game.turn != 0 {
                return Err("the setup is over".to_string());
            }
            tryout(&l.game, action, from, games).map(|w| w.to_string())
        })?
    })())
}

#[unsafe(no_mangle)]
pub extern "C" fn game_setup_bot(id: u32) -> usize {
    answer_result(with_game(id, |l| {
        if l.game.turn != 0 {
            return Err("the setup is over".to_string());
        }
        // The game's number and the step, not the game's own dice: the same island and moves give the
        // same replies
        let a = setup_move(&l.game, &mut Rng::new(l.seed ^ (l.moves.len() as u32 + 1).wrapping_mul(0x9E3779B9)));
        l.moves.push((l.game.to_act(), a));
        l.game.apply_unchecked(a);
        Ok(action_text(a))
    }).and_then(|r| r))
}

#[unsafe(no_mangle)]
pub extern "C" fn game_spots(id: u32) -> usize {
    answer_result(with_game(id, |l| if l.game.phase == Phase::SetupHut { spots_json(&l.game) } else { paths_json(&l.game) }))
}

#[unsafe(no_mangle)]
pub extern "C" fn game_free(id: u32) {
    GAMES.with(|g| {
        if let Some(slot) = g.borrow_mut().get_mut(id as usize) {
            *slot = None;
        }
    });
}

fn answer(text: String) -> usize {
    OUT.with(|o| {
        let mut o = o.borrow_mut();
        *o = text.into_bytes();
        o.len()
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn alloc(n: usize) -> *mut u8 {
    let mut v = Vec::<u8>::with_capacity(n.max(1));
    let p = v.as_mut_ptr();
    std::mem::forget(v);
    p
}

/// # Safety
/// `p` and `n` must be what alloc() gave and was asked for.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn free(p: *mut u8, n: usize) {
    unsafe { drop(Vec::from_raw_parts(p, 0, n.max(1))) }
}

#[unsafe(no_mangle)]
pub extern "C" fn out() -> *const u8 {
    OUT.with(|o| o.borrow().as_ptr())
}

/// # Safety
/// `p` must point to `n` bytes of UTF-8.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn island(p: *const u8, n: usize) -> usize {
    let input = unsafe { std::slice::from_raw_parts(p, n) };
    let Ok(text) = std::str::from_utf8(input) else { return answer("error the input isn't UTF-8".into()) };
    let (seed, settings) = text.split_once('\n').unwrap_or((text, ""));
    answer(match Settings::parse(settings).and_then(|s| generate(&s, seed)) {
        Ok(island) => island.to_json(),
        Err(why) => format!("error {why}"),
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn settings_table() -> usize {
    answer(Settings::table_json())
}

#[unsafe(no_mangle)]
pub extern "C" fn source_hash() -> usize {
    answer(crate::SOURCE_HASH.into())
}
