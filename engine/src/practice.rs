// Opening practice: how good is a Hut or Path in setup? Two answers, for the practice page:
//   tryout: put it there, let the bots finish the setup and play whole games, and count the wins. The
//     same seeds for every choice, so choices are compared on the same dice.
//   spots_json / paths_json: the facts a person weighs (dots, resources, market, room to grow), to
//     explain the difference.
// Only the base game is practised, so no gold, ships or commodities here.
use crate::bot::{Bot, Greedy, spot_value};
use crate::game::{Action, Game, NOBODY, Phase};
use crate::hex::listed;
use crate::island::{ANY, pips};
use crate::rng::Rng;
use crate::sim::finish;

const MAX_TURNS: u32 = 400;

// The seat to act plays `a`, then bots play everyone to the end, `games` times over with dice and
// decks number `from`, `from + 1`, ... How many of them that seat won.
pub fn tryout(g: &Game, a: Action, from: u32, games: u32) -> Result<u32, String> {
    let mut legal = Vec::new();
    g.legal(&mut legal);
    if !legal.contains(&a) {
        return Err("that isn't allowed here".into());
    }
    let me = g.to_act();
    let mut wins = 0;
    for i in from..from.wrapping_add(games) {
        let mut h = g.clone();
        let seed = Rng::new(i.wrapping_mul(0x9E3779B9)).next_u32();
        h.rng = Rng::new(seed);
        h.rng.shuffle(&mut h.deck); // nobody knows the deck, so neither does the analysis
        h.apply_unchecked(a);
        while h.turn == 0 {
            let mut pick = Rng::new(h.rng.next_u32());
            let next = setup_move(&h, &mut pick);
            h.apply_unchecked(next);
        }
        let mut bots: Vec<Box<dyn Bot>> = (0..h.players)
            .map(|p| Box::new(Greedy::weighing(seed ^ (p as u32 + 1).wrapping_mul(0x85EBCA6B))) as Box<dyn Bot>)
            .collect();
        finish(&mut h, &mut bots, MAX_TURNS)?;
        wins += (h.winner == me) as u32;
    }
    Ok(wins)
}

// A sensible setup move that varies: people don't all pick the same corner, and a spot that's only good
// after one exact reply isn't good. Used for the rest of the setup in a tryout, and for the opponents
// at the practice table. A Path heads for the best spot beyond it.
pub fn setup_move(g: &Game, rng: &mut Rng) -> Action {
    const VARIETY: f64 = 6.0; // in points of win chance: about 2 or 3 dots
    if g.phase == Phase::SetupHut {
        let best = promising(g).into_iter()
            .map(|(v, c)| (v + VARIETY * rng.next_f64(), c))
            .max_by(|a, b| a.0.total_cmp(&b.0));
        return Action::Hut(best.expect("a free corner").1);
    }
    let mut legal = Vec::new();
    g.legal(&mut legal);
    Greedy::new(rng.next_u32()).choose(g, &legal)
}

// Dots (pips) a corner collects for each resource
pub fn corner_pips(g: &Game, c: usize) -> [u32; 5] {
    let b = &g.board;
    let mut out = [0; 5];
    for h in listed(&b.graph.corner_hexes[c]) {
        if (b.resource[h] as usize) < 5 {
            out[b.resource[h] as usize] += pips(b.number[h]);
        }
    }
    out
}

fn market(g: &Game, c: usize) -> String {
    match g.board.corner_market[c] {
        NOBODY => "null".into(),
        m => match g.board.market_kind[m as usize] {
            ANY => "\"any\"".into(),
            k => k.to_string(),
        },
    }
}

// The free corners where a Hut could go after one more Path from corner n, coming from corner `from`
fn beyond(g: &Game, from: usize, n: usize) -> Vec<usize> {
    let gr = &g.board.graph;
    if g.corner_owner[n] != NOBODY {
        return Vec::new(); // can't build on through someone's building
    }
    listed(&gr.corner_corners[n]).enumerate()
        .filter(|&(k, m)| {
            let e = gr.corner_edges[n][k] as usize;
            m != from && g.edge_owner[e] == NOBODY && g.board.edge_land[e] && g.spaced(m)
        })
        .map(|(_, m)| m)
        .collect()
}

fn total(g: &Game, c: usize) -> u32 {
    corner_pips(g, c).iter().sum()
}

// What a dot of each resource, a resource you don't have yet, and a market add to the win chance (in
// points), for the first and the second Hut. Fitted to `cli openings --facts` (Dec 2026: 24 islands, 4
// players, every corner tried): a Fish dot is worth half a Copper dot, a market about one dot, and the
// second Hut should fill the gaps. site/js/openings.js weighs its reasons the same way.
const WORTH: [([f64; 5], f64, f64); 2] = [([2.4, 2.6, 2.0, 2.6, 1.3], 1.1, 3.0), ([2.2, 1.9, 1.5, 3.3, 0.9], 5.9, 3.1)];

// Every corner the seat to act may put a Hut on, most promising first: the page only tries out the
// first dozen
pub fn shortlist(g: &Game) -> Vec<u16> {
    let mut spots = promising(g);
    spots.sort_by(|a, b| b.0.total_cmp(&a.0).then(a.1.cmp(&b.1)));
    spots.into_iter().map(|(_, c)| c).collect()
}

// How promising each corner the seat to act may take is, in points of win chance
pub(crate) fn promising(g: &Game) -> Vec<(f64, u16)> {
    let me = g.to_act();
    let (dot, new, market) = WORTH[(g.setup_step as usize >= g.players) as usize];
    let mut have = [0; 5];
    for c in (0..g.corner_owner.len()).filter(|&c| g.corner_owner[c] == me) {
        for (h, d) in have.iter_mut().zip(corner_pips(g, c)) {
            *h += d;
        }
    }
    let promise = |c: usize| {
        let dots = corner_pips(g, c);
        let each: f64 = (0..5).map(|r| dots[r] as f64 * dot[r] + if dots[r] > 0 && have[r] == 0 { new } else { 0.0 }).sum();
        each + if g.board.corner_market[c] != NOBODY { market } else { 0.0 }
    };
    let mut legal = Vec::new();
    g.legal(&mut legal);
    legal.iter()
        .filter_map(|a| match *a { Action::Hut(c) => Some((promise(c as usize), c)), _ => None })
        .collect()
}

// Every corner the seat to act may put a Hut on, most promising first:
// [{"corner", "pips": [5], "market": null|"any"|0-4, "room": free Hut spots two Paths away,
//   "next": the most dots among them}]
pub fn spots_json(g: &Game) -> String {
    let gr = &g.board.graph;
    let items: Vec<String> = shortlist(g).iter().map(|&c| {
        let c = c as usize;
        let mut room: Vec<usize> = listed(&gr.corner_corners[c]).enumerate()
            .filter(|&(k, _)| { let e = gr.corner_edges[c][k] as usize; g.edge_owner[e] == NOBODY && g.board.edge_land[e] })
            .flat_map(|(_, n)| beyond(g, c, n)).collect();
        room.sort();
        room.dedup();
        let next = room.iter().map(|&m| total(g, m)).max().unwrap_or(0);
        format!("{{\"corner\":{c},\"pips\":{:?},\"market\":{},\"room\":{},\"next\":{next}}}", corner_pips(g, c), market(g, c), room.len())
    }).collect();
    format!("[{}]", items.join(","))
}

// The setup Path: each edge it may take, and the best free Hut spot one Path further on:
// [{"edge", "spot": corner or null, "pips": [5] or null, "market", "room": how many such spots}]
pub fn paths_json(g: &Game) -> String {
    let Phase::SetupPath { hut } = g.phase else { return "[]".into() };
    let gr = &g.board.graph;
    let mut legal = Vec::new();
    g.legal(&mut legal);
    let items: Vec<String> = legal.iter().filter_map(|a| {
        let Action::Path(e) = *a else { return None };
        let n = gr.edge_corners[e as usize].iter().map(|&c| c as usize).find(|&c| c != hut as usize)?;
        let spots = beyond(g, hut as usize, n);
        let p = g.to_act();
        let best = spots.iter().copied().max_by(|&a, &b| spot_value(g, p, a).total_cmp(&spot_value(g, p, b)));
        Some(match best {
            Some(c) => format!("{{\"edge\":{e},\"spot\":{c},\"pips\":{:?},\"market\":{},\"room\":{}}}", corner_pips(g, c), market(g, c), spots.len()),
            None => format!("{{\"edge\":{e},\"spot\":null,\"pips\":null,\"market\":null,\"room\":0}}"),
        })
    }).collect();
    format!("[{}]", items.join(","))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::island::generate;
    use crate::settings::Settings;

    // A game where `steps` Huts and Paths have been placed by bots
    fn setup(players: usize, seed: &str, steps: usize) -> Game {
        let s = Settings::parse_for("", players).unwrap();
        let mut g = Game::new(&generate(&s, seed).unwrap(), &s, players, 7);
        let mut bot = Greedy::new(1);
        let mut legal = Vec::new();
        for _ in 0..steps {
            g.legal(&mut legal);
            let a = bot.choose(&g, &legal);
            g.apply_unchecked(a);
        }
        g
    }

    #[test]
    fn tryouts_repeat_add_up_and_leave_the_game_alone() {
        let g = setup(4, "betta", 4);
        let a = Action::Hut(shortlist(&g)[0]);
        let all = tryout(&g, a, 0, 60).unwrap();
        assert_eq!(all, tryout(&g, a, 0, 60).unwrap());
        assert_eq!(all, tryout(&g, a, 0, 25).unwrap() + tryout(&g, a, 25, 35).unwrap(), "pieces of the work add up");
        assert_eq!((g.phase, g.setup_step, g.turn), (Phase::SetupHut, 2, 0));
        assert!(tryout(&g, Action::Hut(u16::MAX), 0, 1).is_err());
        assert!(tryout(&g, Action::Roll, 0, 1).is_err());
    }

    #[test]
    fn a_promising_corner_wins_more_than_a_poor_one_at_every_table_size() {
        for players in 2..=6 {
            let g = setup(players, "betta", 2);
            let list = shortlist(&g);
            let wins = |c: u16| tryout(&g, Action::Hut(c), 0, 200).unwrap();
            let (good, poor) = (wins(list[0]), wins(*list.last().unwrap()));
            assert!(good > poor + 10, "{players} players: {good} and {poor} of 200");
        }
    }

    // Trying every corner of one seat's second Hut: the wins are that seat's, whoever moves next
    #[test]
    fn the_last_path_is_judged_for_the_seat_that_places_it() {
        let g = setup(3, "betta", 11);
        assert_eq!(g.to_act(), 0);
        assert!(matches!(g.phase, Phase::SetupPath { .. }));
        let mut legal = Vec::new();
        g.legal(&mut legal);
        for &a in &legal {
            let w = tryout(&g, a, 0, 150).unwrap();
            assert!((10..140).contains(&w), "{w}");
        }
    }

    #[test]
    fn the_facts_match_the_board() {
        let g = setup(4, "betta", 5);
        let Phase::SetupPath { hut } = g.phase else { panic!() };
        let text = paths_json(&g);
        let mut legal = Vec::new();
        g.legal(&mut legal);
        assert_eq!(text.matches("\"edge\"").count(), legal.len());
        // Nobody can build beside the new Hut, so no "room" is ever next to a building
        for n in listed(&g.board.graph.corner_corners[hut as usize]) {
            for m in beyond(&g, hut as usize, n) {
                assert!(g.spaced(m) && m != hut as usize);
            }
        }
        let g = setup(4, "betta", 0);
        assert_eq!(spots_json(&g).matches("\"corner\"").count(), 54);
        let c = shortlist(&g)[0] as usize;
        let dots: u32 = listed(&g.board.graph.corner_hexes[c]).map(|h| if g.board.resource[h] < 5 { pips(g.board.number[h]) } else { 0 }).sum();
        assert_eq!(total(&g, c), dots);
        assert_eq!(paths_json(&g), "[]");
    }
}
