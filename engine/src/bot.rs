// A simple bot with no lookahead: it builds where the dice pay best, works toward the best free spot
// it can reach, trades toward what it's missing, and sends the squall at the leader. It's the
// simulator's opponent for balance checks, and the first bot to play against. Stronger bots (search,
// learning) come later and will be measured against this one.
//
// It only looks at what its seat may see: its own hand, the board, and public counts.
use crate::game::*;
use crate::hex::listed;
use crate::island::pips;
use crate::practice::promising;
use crate::rng::Rng;

// The Easy bot's slips: how far below the best its setup corners may fall, and how often it ends its turn
// instead of going on (asked before every move of its turn, so it adds up)
const SLOPPY: f64 = 0.3;
const FORGETS: f64 = 0.12;

#[path = "bot_city.rs"]
mod city;
#[path = "bot_explore.rs"]
mod explore;

// Every bot (F13 in EXPANSIONS.md): it picks one of the legal actions for the seat to act, and answers
// trade offers made to it. A bot must always be able to pick from whatever legal() offers, so a new
// rule only needs its actions in legal() for every bot to keep finishing games; Greedy then gets a
// sensible rule for it.
pub trait Bot {
    fn choose(&mut self, g: &Game, legal: &[Action]) -> Action;
    fn answer(&mut self, g: &Game, seat: u8) -> bool;
}

// Picks any legal action at random and answers offers at random: the "never stuck" check for new
// rules (it reaches odd corners of the rules quickly) and the floor every real bot must beat
pub struct RandomBot {
    pub rng: Rng,
}

impl RandomBot {
    pub fn new(seed: u32) -> RandomBot {
        RandomBot { rng: Rng::new(seed) }
    }
}

impl Bot for RandomBot {
    fn choose(&mut self, _g: &Game, legal: &[Action]) -> Action {
        *self.rng.pick(legal)
    }
    fn answer(&mut self, _g: &Game, _seat: u8) -> bool {
        self.rng.below(2) == 0
    }
}

impl Bot for Greedy {
    fn choose(&mut self, g: &Game, legal: &[Action]) -> Action {
        Greedy::choose(self, g, legal)
    }
    fn answer(&mut self, g: &Game, seat: u8) -> bool {
        Greedy::answer(self, g, seat)
    }
}

pub struct Greedy {
    pub rng: Rng,
    pub offers: bool,      // makes trade offers to other players (off: the original Greedy)
    pub offered_turn: u32, // the turn of its last offer (one a turn)
    pub weighs: bool,      // picks its goal by what pays back soonest (weigh); off: a Lodge first, always
    pub hard: bool,        // the Hard bot's extras on top of that: a better setup, and the expansions
    pub easy: bool,        // the Easy bot: slips (slip)
}

enum Goal {
    Hut,
    Lodge,
    Edge(usize),     // the next Path toward the target spot
    ShipEdge(usize), // the sea expansion: the next ship toward a spot reached by sea
    Project,
}

impl Greedy {
    pub fn new(seed: u32) -> Greedy {
        Greedy { rng: Rng::new(seed), offers: true, offered_turn: u32::MAX, weighs: false, hard: false, easy: false }
    }

    // The original Greedy, which never offers trades (kept for the base game's fingerprint)
    pub fn plain(seed: u32) -> Greedy {
        Greedy { rng: Rng::new(seed), offers: false, ..Greedy::new(seed) }
    }

    // Greedy for the base game that weighs its goals against its own income: the opening practice's
    // judge. The others go for a Lodge whenever they own a Hut, so without Stone they save for ever,
    // which would make every opening without Stone look hopeless.
    pub fn weighing(seed: u32) -> Greedy {
        Greedy { weighs: true, ..Greedy::new(seed) }
    }

    // The bots people can play against: Greedy is Normal
    pub fn hard(seed: u32) -> Greedy {
        Greedy { hard: true, ..Greedy::weighing(seed) }
    }
    pub fn easy(seed: u32) -> Greedy {
        Greedy { easy: true, offers: false, ..Greedy::new(seed) }
    }

    // The Hard bot's setup Huts (the city expansion's Lodge too). On the base game's board, what opening
    // practice found to win; elsewhere the dots, with Stone and Grain (Lodges) worth more.
    fn hard_setup(&mut self, g: &Game, p: u8, legal: &[Action]) -> Action {
        if !g.sea() && !g.city() && !g.explore() && !g.raider_attack() && !g.traders() {
            let best = promising(g).into_iter().max_by(|a, b| a.0.total_cmp(&b.0));
            return Action::Hut(best.expect("a free corner").1);
        }
        let lodges = if g.cloth() { 1.0 } else { 1.4 }; // (Cloth is won with ships)
        let have = production(g, p);
        let value = |c: usize| {
            let b = &g.board;
            let mut new = [0.0; 5];
            let dots: f64 = listed(&b.graph.corner_hexes[c]).map(|h| {
                let n = pips(b.number[h]) as f64;
                match b.resource[h] {
                    GOLD => 1.2 * n,
                    r if r < 5 => {
                        if have[r as usize] == 0 {
                            new[r as usize] = if g.explore() { 2.0 } else { 1.5 };
                        }
                        n * if !g.explore() && (r == 1 || r == 2) { lodges } else { 1.0 }
                    }
                    _ => 0.0,
                }
            }).sum();
            dots + new.iter().sum::<f64>()
        };
        self.best_by(legal, |a| match a {
            Action::Hut(c) | Action::Lodge(c) => value(*c as usize),
            _ => f64::MIN,
        })
    }

    // The Easy bot's mistakes, or None to play on as Greedy would: it settles for a so-so corner, forgets to
    // build now and then, and sends the squall and steals without looking who leads.
    // (Never a move that only harms itself, so it still plays like a person learning.)
    fn slip(&mut self, g: &Game, p: u8, legal: &[Action]) -> Option<Action> {
        match g.phase {
            Phase::SetupHut => {
                let spread = 1.0 + SLOPPY * self.rng.next_f64();
                let best = legal.iter().filter_map(|a| if let Action::Hut(c) = a { Some(spot_value(g, p, *c as usize)) } else { None }).fold(0.0, f64::max);
                self.best_of(legal, |a| match a {
                    Action::Hut(c) => Some(-(spot_value(g, p, *c as usize) - best / spread).abs()),
                    _ => None,
                })
            }
            Phase::Main if self.rng.next_f64() < FORGETS && legal.contains(&Action::EndTurn) => Some(Action::EndTurn),
            Phase::MoveSquall { .. } => {
                let fine: Vec<Action> = legal.iter().copied().filter(|a| match a {
                    Action::Squall(h) => squall_value(g, p, *h as usize) > 0.0,
                    _ => false,
                }).collect();
                if fine.is_empty() { None } else { Some(*self.rng.pick(&fine)) }
            }
            Phase::Steal => Some(*self.rng.pick(legal)),
            _ => None,
        }
    }

    pub fn choose(&mut self, g: &Game, legal: &[Action]) -> Action {
        if legal.len() == 1 {
            return legal[0];
        }
        let p = g.to_act();
        if self.easy {
            if let Some(a) = self.slip(g, p, legal) {
                return a;
            }
        }
        if self.hard && g.phase == Phase::SetupHut {
            return self.hard_setup(g, p, legal);
        }
        if g.explore() {
            if let Some(a) = self.explore_choose(g, p, legal) {
                return a;
            }
        }
        if g.city() {
            let need = self.plan(g, p).1;
            if let Some(a) = self.city_choose(g, p, legal, need) {
                return a;
            }
        }
        match g.phase {
            Phase::SetupHut => self.best_by(legal, |a| match a {
                Action::Hut(c) => spot_value(g, p, *c as usize),
                _ => f64::MIN,
            }),
            Phase::SetupPath { .. } => self.best_by(legal, |a| match a {
                Action::Path(e) => best_spot_beyond(g, p, *e as usize),
                _ => f64::MIN,
            }),
            Phase::Decide if g.deciding().map(|d| d.decision) == Some(Decision::Drive) => drive_choice(g, p, legal),
            Phase::Decide => {
                let need = self.plan(g, p).1;
                let hand = g.hands[p as usize];
                self.best_by(legal, |a| match a {
                    // Lose what's least needed; take (gold) what's most short
                    Action::Discard(r) => hand[*r as usize] as f64 - need[*r as usize] as f64,
                    Action::Take(r) => need[*r as usize] as f64 - hand[*r as usize] as f64,
                    // Event cards: give what's least needed, to whoever is furthest behind; rob the
                    // leader; damage any Path (they're repaired later)
                    Action::Gift(to, r) => hand[*r as usize] as f64 - need[*r as usize] as f64 - g.renown(*to as usize) as f64 / 10.0,
                    Action::Rob(v) => g.renown(*v as usize) as f64 * 10.0 + g.cards(*v as usize) as f64,
                    Action::Damage(_) => 0.0,
                    // The two-player variant: a neutral Hut where the other player would most like to
                    // build (denying it); neutral Paths anywhere
                    Action::NeutralHut(_, c) => spot_value(g, 1 - p, *c as usize),
                    Action::NeutralPath(..) => 0.0,
                    // Merchant trains: bid up to 2 spare Fish/Grain when a wagon spot is worth it; place
                    // the wagon where it helps this bot most
                    Action::Bid(f, gr) => {
                        let worth = g.wagon_spots().iter().map(|s| wagon_value(g, p, s.0)).fold(f64::MIN, f64::max);
                        let spare = |r: usize| hand[r].saturating_sub(need[r]);
                        let target = if worth >= 1.0 { (spare(4) + spare(2)).min(2) } else { 0 };
                        let fits = *f <= spare(4) && *gr <= spare(2);
                        -((*f + *gr) as f64 - target as f64).abs() + if fits { 0.0 } else { -10.0 }
                    }
                    Action::Wagon(e) => wagon_value(g, p, *e as usize),
                    // Raider attack: guard the coast by its own buildings, send raiders at the leader
                    Action::Capture(h) => threat(g, p, *h as usize) + g.raiders_on[*h as usize] as f64 * 0.1,
                    Action::PlaceGuard(e) => guard_value(g, p, *e as usize),
                    Action::MoveRaider(f, t) => {
                        let from = if *f == crate::hex::NONE { 0.0 } else { threat(g, p, *f as usize) };
                        from - threat(g, p, *t as usize) + leader_on(g, p, *t as usize)
                    }
                    Action::GuardMove(f, t) => guard_value(g, p, *t as usize) - guard_value(g, p, *f as usize),
                    Action::GuardRun(f, t) => guard_value(g, p, *t as usize) - guard_value(g, p, *f as usize) - 0.5,
                    Action::Skip => 0.01,
                    // Traders and raiders: a raider onto the leader's Path, off this bot's own
                    Action::BarbarianTo(f, t) => {
                        let on = |e: u16| g.edge_owner[e as usize];
                        let to = if on(*t) == NOBODY || on(*t) == p { -0.5 * (on(*t) == p) as u8 as f64 } else { g.renown(on(*t) as usize) as f64 };
                        to + if on(*f) == p { 1.0 } else { 0.0 }
                    }
                    _ => f64::MIN,
                })
            }
            Phase::Rolled { .. } | Phase::SecondRoll | Phase::VoteDone | Phase::TurnEnd | Phase::ExpelDone => legal[0],
            Phase::MoveSquall { .. } => self.best_by(legal, |a| match a {
                Action::Squall(h) => squall_value(g, p, *h as usize),
                Action::Pirate(h) => pirate_value(g, p, *h as usize),
                _ => f64::MIN,
            }),
            Phase::Steal => self.best_by(legal, |a| match a {
                Action::Steal(v) => g.renown(*v as usize) as f64 * 10.0 + g.cards(*v as usize) as f64,
                _ => f64::MIN,
            }),
            Phase::Harvest { .. } => {
                let (_, need) = self.plan(g, p);
                let hand = g.hands[p as usize];
                self.best_by(legal, |a| match a {
                    Action::Take(r) => need[*r as usize] as f64 - hand[*r as usize] as f64,
                    _ => f64::MIN,
                })
            }
            // Market Day: the resource it's most short of for its goal
            Phase::MarketDay => {
                let (_, need) = self.plan(g, p);
                let hand = g.hands[p as usize];
                self.best_by(legal, |a| match a {
                    Action::Take(r) => need[*r as usize] as f64 - hand[*r as usize] as f64,
                    _ => f64::MIN,
                })
            }
            Phase::FreeBuild { .. } => match self.plan(g, p).0 {
                Goal::Edge(e) if legal.contains(&Action::Path(e as u16)) => Action::Path(e as u16),
                Goal::ShipEdge(e) if legal.contains(&Action::Ship(e as u16)) => Action::Ship(e as u16),
                _ => *self.rng.pick(legal),
            },
            Phase::PreRoll => {
                if self.pilot_wanted(g, p) && legal.contains(&Action::Play(Project::Pilot)) {
                    Action::Play(Project::Pilot)
                } else {
                    Action::Roll
                }
            }
            Phase::Main => self.main(g, p, legal),
            Phase::Over => legal[0],
        }
    }

    fn main(&mut self, g: &Game, p: u8, legal: &[Action]) -> Action {
        // Anything worth Renown that's affordable now: the best Lodge or Hut
        let lodge = self.best_of(legal, |a| match a {
            Action::Lodge(c) => Some(spot_value(g, p, *c as usize)),
            _ => None,
        });
        if let Some(a) = lodge {
            return a;
        }
        let hut = self.best_of(legal, |a| match a {
            Action::Hut(c) => Some(spot_value(g, p, *c as usize)),
            _ => None,
        });
        if let Some(a) = hut {
            return a;
        }
        let (goal, need) = self.plan(g, p);
        if let Goal::ShipEdge(e) = goal {
            if legal.contains(&Action::Ship(e as u16)) {
                return Action::Ship(e as u16);
            }
        }
        // Wonders: claim one as soon as possible, then build its levels whenever affordable; the
        // Forgotten Tribe: place a market as soon as there's a spot
        if let Some(&a) = legal.iter().find(|a| matches!(a, Action::ClaimWonder(_) | Action::BuildWonder | Action::PlaceMarket(_))) {
            return a;
        }
        // The two-player variant: trade tokens send the squall off this bot's own hex
        if legal.contains(&Action::SquallHome) && g.squall != crate::hex::NONE && g.board.graph.hex_corners[g.squall as usize].iter().any(|&c| g.corner_owner[c as usize] == p) {
            return Action::SquallHome;
        }
        // Event cards: a damaged Path stops new Paths; repair it as soon as it can be afforded
        if let Some(&a) = legal.iter().find(|a| matches!(a, Action::Repair(_))) {
            return a;
        }
        if let Goal::Edge(e) = goal {
            if legal.contains(&Action::Path(e as u16)) {
                return Action::Path(e as u16);
            }
            // Rivers: the way on is a bridge
            if legal.contains(&Action::Bridge(e as u16)) {
                return Action::Bridge(e as u16);
            }
        }
        // Traders and raiders: upgrade the wagon whenever it can be paid for
        if legal.contains(&Action::UpgradeWagon) {
            return Action::UpgradeWagon;
        }
        // Raider attack: orders bring knights (until all 6 are out)
        if g.raider_attack() && legal.contains(&Action::Buy(0)) && g.edge_knights(p) < EDGE_KNIGHTS {
            return Action::Buy(0);
        }
        // Rivers: coins buy what's short; a spare resource buys a coin when this bot is Poor
        if g.rivers() || g.raider_attack() || g.traders() || g.explore() {
            let hand = g.hands[p as usize];
            if let Some(r) = (0..5).filter(|&r| hand[r] < need[r]).max_by_key(|&r| need[r] - hand[r]) {
                if legal.contains(&Action::SpendCoins(r as u8)) {
                    return Action::SpendCoins(r as u8);
                }
            }
            if g.poor(p as usize) {
                if let Some(r) = (0..5).filter(|&r| hand[r] >= need[r] + g.rate(p, r)).max_by_key(|&r| hand[r] - need[r]) {
                    return Action::BuyCoin(r as u8);
                }
            }
        }
        let short = (0..5).any(|r| g.hands[p as usize][r] < need[r]);
        // Fishing: the old boot goes to the leader; fish buy a project at 7, send the squall off this
        // bot's buildings, a Path toward its goal, or a resource it's short of
        if g.fishing() {
            if let Some(a) = self.best_of(legal, |a| match a {
                Action::GiveBoot(s) => Some(g.renown(*s as usize) as f64),
                _ => None,
            }) {
                return a;
            }
            let total = g.fish_total(p as usize);
            let squall_on_me = g.squall != crate::hex::NONE && g.board.graph.hex_corners[g.squall as usize].iter().any(|&c| g.corner_owner[c as usize] == p);
            let pick = if legal.contains(&Action::Fish(4)) {
                Some(4)
            } else if squall_on_me && legal.contains(&Action::Fish(0)) {
                Some(0)
            } else if matches!(goal, Goal::Edge(..)) && total >= 6 && legal.contains(&Action::Fish(3)) {
                Some(3)
            } else if short && total >= 6 && legal.contains(&Action::Fish(2)) {
                Some(2)
            } else {
                None
            };
            if let Some(k) = pick {
                return Action::Fish(k);
            }
        }
        for k in [Project::Harvest, Project::MarketDay, Project::RoadCrew] {
            let worth = match k {
                Project::RoadCrew => matches!(goal, Goal::Edge(..) | Goal::ShipEdge(..)),
                Project::MarketDay => short,
                _ => true,
            };
            if worth && legal.contains(&Action::Play(k)) {
                return Action::Play(k);
            }
        }
        if self.pilot_wanted(g, p) && legal.contains(&Action::Play(Project::Pilot)) {
            return Action::Play(Project::Pilot);
        }
        // Its own open offer: trade with whoever accepted (the one furthest behind), take a counter
        // that still helps, otherwise take it back
        if let Some(o) = g.offer {
            let deal = self.best_of(legal, |a| match a {
                Action::Deal(s) => Some(-(g.renown(*s as usize) as f64)),
                _ => None,
            });
            if let Some(a) = deal {
                return a;
            }
            let _ = o;
            if legal.contains(&Action::Withdraw) {
                return Action::Withdraw;
            }
        }
        // Offer another player a 1-for-1: a spare card for one it's short of (once a turn)
        if self.offers && g.offer.is_none() && g.offers_left() && self.offered_turn != g.turn {
            let hand = g.hands[p as usize];
            let short = (0..5).filter(|&r| hand[r] < need[r]).max_by_key(|&r| need[r] - hand[r]);
            let spare = (0..5).filter(|&r| hand[r] > need[r]).max_by_key(|&r| hand[r] - need[r]);
            if let (Some(get), Some(give)) = (short, spare) {
                let target = g.win_target(p as usize);
                let to: u8 = (0..g.players).filter(|&s| s != p as usize && g.renown(s) + 2 < target && g.hands[s][get] > 0).map(|s| 1u8 << s).sum();
                let (mut give_cards, mut get_cards) = ([0u8; 8], [0u8; 8]);
                give_cards[give] = 1;
                get_cards[get] = 1;
                if to != 0 && g.offer_ok(&give_cards, &get_cards, to).is_ok() {
                    self.offered_turn = g.turn;
                    return Action::Offer { give: give_cards, get: get_cards, to, open: false };
                }
            }
        }
        // Trade a surplus toward the goal: give what's most over need, get what's most short
        let hand = g.hands[p as usize];
        let short = (0..5).filter(|&r| hand[r] < need[r]).max_by_key(|&r| need[r] - hand[r]);
        if let Some(get) = short {
            let give = (0..5)
                .filter(|&r| r != get && hand[r] >= need[r] + g.rate(p, r))
                .max_by_key(|&r| hand[r] - need[r]);
            if let Some(give) = give {
                return Action::Trade(give as u8, get as u8);
            }
        }
        // Projects: when that's the goal, or to spend a hand that a 7 would halve
        let buy = matches!(goal, Goal::Project) || g.cards(p as usize) > g.settings().discard_over as u32;
        if buy {
            let pick = self.best_of(legal, |a| match a {
                Action::Buy(slot) => Some(match g.row.get(*slot as usize).copied() {
                    Some(k) if k == Project::Lighthouse as u8 => 3.0,
                    Some(k) if k == Project::Harvest as u8 => 2.0,
                    _ => 1.0,
                }),
                _ => None,
            });
            if let Some(a) = pick {
                return a;
            }
        }
        Action::EndTurn
    }

    // Answer the open offer made to `seat`: yes if it gets cards this bot is short of for its goal
    // without giving away ones it needs, and never help someone within 2 Renown of winning
    pub fn answer(&self, g: &Game, seat: u8) -> bool {
        let Some(o) = g.offer else { return false };
        let s = seat as usize;
        if !afford(&g.hands[s], &o.get) || g.renown(g.current as usize) + 2 >= g.settings().win as u32 {
            return false;
        }
        let need = self.plan(g, seat).1;
        let hand = g.hands[s];
        let mut score = 0.0;
        for r in 0..5 {
            let (short, spare) = (need[r].saturating_sub(hand[r]) as f64, hand[r].saturating_sub(need[r]) as f64);
            let (gain, loss) = (o.give[r] as f64, o.get[r] as f64);
            score += gain.min(short) * 2.0 + (gain - gain.min(short)) * 0.3;
            score -= loss.min(spare) * 0.5 + (loss - loss.min(spare)) * 2.0;
        }
        score > 0.4
    }

    // What to work toward, and what it costs
    fn plan(&self, g: &Game, p: u8) -> (Goal, Hand) {
        if self.weighs && !g.explore() && !g.pirate_islands() {
            return weigh(g, p);
        }
        let pu = p as usize;
        let pieces = g.pieces[pu];
        let spot = if pieces[P_HUT] > 0 { reachable_spot(g, p) } else { None };
        if let Some((_, 0, _)) = spot {
            return (Goal::Hut, HUT_COST);
        }
        // The exploration expansion: settlers are how the island grows
        if g.explore() && pieces[P_HUT] > 0 && g.ex.settlers_left[pu] > 0 && g.settle_spot_left(p) {
            if pieces[P_LODGE] > 0 && g.huts(pu) > 1 && afford(&g.hands[pu], &SETTLER_COST) {
                return (Goal::Project, HARBOUR_COST);
            }
            return (Goal::Project, SETTLER_COST);
        }
        // Raider attack: with raiders gathering on this bot's coast, orders (knights) come first
        if g.raider_attack() && g.edge_knights(p) < EDGE_KNIGHTS {
            let danger: f64 = g.coast.iter().map(|&h| threat(g, p, h as usize)).sum();
            if danger >= 2.0 {
                return (Goal::Project, PROJECT_COST);
            }
        }
        // (The Hard bot in the Pirate Islands: not while a Lodge is far off)
        let patient = !self.hard || rolls_to_pay(g, p, &production(g, p), &LODGE_COST) < 20.0;
        if pieces[P_LODGE] > 0 && g.huts(pu) > 0 && patient {
            return (Goal::Lodge, LODGE_COST);
        }
        // Wonders: once claimed, save for its levels (a finished wonder wins)
        if g.wonders_on() && g.wonder_of[pu] != NOBODY && g.wonder_level[pu] < 4 && (g.wonder_level[pu] > 0 || spot.is_none()) {
            return (Goal::Project, WONDERS[g.wonder_of[pu] as usize].cost());
        }
        // The Pirate Islands: two warships first (the fleet strips the undefended), then the line to the
        // fortress, then more Pilots for warships
        if g.pirate_islands() && !g.fort_taken[pu] && g.warships(pu) < 2 && g.ship_line.iter().any(|&(o, _)| o == p) && !g.deck.is_empty() {
            return (Goal::Project, PROJECT_COST);
        }
        if g.pirate_islands() && !g.fort_taken[pu] {
            if g.line_target(pu).is_some() && pieces[P_SHIP] > 0 {
                let mut next = Vec::new();
                g.legal_line_ships(p, &mut next);
                if let Some(Action::Ship(e)) = next.first() {
                    return (Goal::ShipEdge(*e as usize), SHIP_COST);
                }
            } else if g.line_target(pu).is_none() {
                return (Goal::Project, PROJECT_COST);
            }
        }
        // The Forgotten Tribe: sail for the prizes around the small islands
        if g.tribe() && pieces[P_SHIP] > 0 {
            if let Some((d, e)) = reachable_prize(g, p) {
                if d <= 5 {
                    return (Goal::ShipEdge(e), SHIP_COST);
                }
            }
        }
        // Cloth: link to a village not yet traded with (cloth is Renown), by ship
        if g.cloth() && pieces[P_SHIP] > 0 {
            if let Some((d, e)) = reachable_village(g, p) {
                if d <= 12 {
                    return (Goal::ShipEdge(e), SHIP_COST);
                }
            }
        }
        // The sea expansion: sail when the best spot reached by ships beats the best by Paths
        if g.sea() && pieces[P_HUT] > 0 && pieces[P_SHIP] > 0 {
            let by_land = spot.map_or(f64::MIN, |(c, d, _)| spot_value(g, p, c) - 2.0 * d as f64);
            if let Some((c, d, Some(e))) = reachable_by_sea(g, p) {
                if sea_score(g, p, c, d) > by_land {
                    return (Goal::ShipEdge(e), SHIP_COST);
                }
            }
        }
        if let Some((_, _, Some(e))) = spot {
            return (Goal::Edge(e), PATH_COST);
        }
        // The city expansion has no projects: knights instead
        (Goal::Project, if g.city() { KNIGHT_COST } else { PROJECT_COST })
    }

    // When the squall sits on one of its buildings, or one more Pilot would take (or keep a lead
    // for) Most Pilots
    fn pilot_wanted(&self, g: &Game, p: u8) -> bool {
        let pu = p as usize;
        if g.pirate_islands() {
            return g.ship_line.iter().any(|&(o, e)| o == p && !g.warship[e as usize]); // a warship to make
        }
        if g.squall == crate::hex::NONE {
            return false; // (the city expansion: no squall before the raiders land)
        }
        let blocked = g.board.graph.hex_corners[g.squall as usize].iter().any(|&c| g.corner_owner[c as usize] == p);
        let next = g.pilots[pu] + 1;
        let title = g.holder(Title::MostPilots) != p
            && next >= g.settings().most_pilots_min
            && (0..g.players).all(|o| o == pu || g.pilots[o] < next);
        blocked || title
    }

    // The legal action with the highest score (ties broken at random)
    fn best_by(&mut self, legal: &[Action], score: impl Fn(&Action) -> f64) -> Action {
        self.best_of(legal, |a| Some(score(a))).unwrap_or(legal[0])
    }

    fn best_of(&mut self, legal: &[Action], score: impl Fn(&Action) -> Option<f64>) -> Option<Action> {
        let mut best: Option<(Action, f64)> = None;
        let mut ties = 0;
        for a in legal {
            let Some(s) = score(a) else { continue };
            match best {
                Some((_, b)) if s < b => {}
                Some((_, b)) if s == b => {
                    ties += 1;
                    if self.rng.below(ties + 1) == 0 {
                        best = Some((*a, s));
                    }
                }
                _ => {
                    best = Some((*a, s));
                    ties = 0;
                }
            }
        }
        best.map(|(a, _)| a)
    }
}

// The goals (a new Hut with the Paths to it, a Lodge, a project), each worth its Renown plus
// the cards its extra dots will bring, against the rolls it takes to pay for: the best of them, and the
// cards the whole of it needs. Then what the expansions add: ships to a spot, a prize or a village, wonders,
// and knights against the raiders.
fn weigh(g: &Game, p: u8) -> (Goal, Hand) {
    const GAME: f64 = 80.0;       // rolls in a usual game
    const PER_RENOWN: f64 = 6.0;  // cards that usually buy 1 Renown
    const PROJECT: f64 = 0.45;    // Lighthouses, Pilots and their title, and the cards the others bring
    const KNIGHT: f64 = 0.3;      // (the city expansion has knights instead of projects)
    let pu = p as usize;
    let pieces = g.pieces[pu];
    let left = (GAME - g.turn as f64).max(12.0);
    let income = production(g, p);
    let worth = |c: usize| {
        let b = &g.board;
        let dots: u32 = listed(&b.graph.corner_hexes[c]).filter(|&h| b.resource[h] != NOBODY).map(|h| pips(b.number[h])).sum();
        1.0 + dots as f64 / 36.0 * left / PER_RENOWN
    };
    let pace = |value: f64, need: &Hand| value / (3.0 + rolls_to_pay(g, p, &income, need));
    let extra = if g.city() { KNIGHT_COST } else { PROJECT_COST };
    let mut best = (pace(if g.city() { KNIGHT } else { PROJECT }, &extra), Goal::Project, extra);
    if g.deck.is_empty() && !g.city() {
        best.0 = 0.0;
    }
    if pieces[P_LODGE] > 0 && g.huts(pu) > 0 {
        let top = (0..g.corner_owner.len()).filter(|&c| g.corner_owner[c] == p && g.corner_kind[c] == HUT).map(worth).fold(0.0, f64::max);
        let score = pace(top, &LODGE_COST);
        if score > best.0 {
            best = (score, Goal::Lodge, LODGE_COST);
        }
    }
    if pieces[P_HUT] > 0 {
        if let Some((c, d, first)) = reachable_spot(g, p) {
            let mut need = HUT_COST;
            for (n, cost) in need.iter_mut().zip(PATH_COST) {
                *n += cost * d as u8;
            }
            let score = pace(worth(c), &need);
            if score > best.0 {
                best = (score, first.map_or(Goal::Hut, Goal::Edge), need);
                if d == 0 {
                    best.1 = Goal::Hut;
                }
            }
        }
        if g.sea() && pieces[P_SHIP] > 0 {
            if let Some((c, d, Some(e))) = reachable_by_sea(g, p) {
                let mut need = HUT_COST;
                for (n, cost) in need.iter_mut().zip(SHIP_COST) {
                    *n += cost * d as u8;
                }
                let region = g.board.corner_region[c];
                let new_island = region < 16 && g.islands_reached[pu] & (1 << region) == 0;
                let bonus = if new_island { g.settings().sea_island_bonus as f64 } else { 0.0 };
                let score = pace(worth(c) + bonus, &need);
                if score > best.0 {
                    best = (score, Goal::ShipEdge(e), need);
                }
            }
        }
    }
    // Ships toward what else the sea scenarios give Renown for
    if g.sea() && pieces[P_SHIP] > 0 {
        let prize = if g.tribe() { reachable_prize(g, p).map(|(d, e)| (3.0, d, e)) }
            else if g.cloth() { reachable_village(g, p).map(|(d, e)| (2.0, d, e)) } else { None };
        if let Some((value, d, e)) = prize {
            let score = pace(value, &SHIP_COST.map(|n| n * d as u8));
            if score > best.0 {
                best = (score, Goal::ShipEdge(e), SHIP_COST);
            }
        }
    }
    if g.wonders_on() && g.wonder_of[pu] != NOBODY && g.wonder_level[pu] < 4 {
        let cost = WONDERS[g.wonder_of[pu] as usize].cost();
        let score = pace(2.5, &cost);
        if score > best.0 {
            best = (score, Goal::Project, cost);
        }
    }
    if g.raider_attack() && g.edge_knights(p) < EDGE_KNIGHTS && g.coast.iter().map(|&h| threat(g, p, h as usize)).sum::<f64>() >= 2.0 {
        return (Goal::Project, PROJECT_COST);
    }
    (best.1, best.2)
}

// About how many rolls until p can pay `need`, from its hand, its dots and the bank's rates
fn rolls_to_pay(g: &Game, p: u8, income: &[u32; 5], need: &Hand) -> f64 {
    const LONGEST: f64 = 128.0;
    let hand = g.hands[p as usize];
    let rates: [f64; 5] = std::array::from_fn(|r| g.rate(p, r) as f64);
    let enough = |rolls: f64| {
        let (mut short, mut spare) = (0.0, 0.0);
        for r in 0..5 {
            let over = hand[r] as f64 + income[r] as f64 / 36.0 * rolls - need[r] as f64;
            if over < 0.0 { short -= over } else { spare += over / rates[r] }
        }
        spare >= short
    };
    if enough(0.0) {
        return 0.0;
    }
    let (mut low, mut high) = (0.0, LONGEST);
    for _ in 0..7 {
        let mid = (low + high) / 2.0;
        if enough(mid) { high = mid } else { low = mid }
    }
    high
}

// How good a corner is for p: its dice pips, plus a bonus for resources p doesn't produce yet and
// for a market
pub(crate) fn spot_value(g: &Game, p: u8, c: usize) -> f64 {
    let b = &g.board;
    let have = production(g, p);
    let mut v = 0.0;
    for h in listed(&b.graph.corner_hexes[c]) {
        let r = b.resource[h];
        if r == NOBODY {
            continue;
        }
        let n = pips(b.number[h]) as f64;
        v += n;
        // A gold field gives whatever's needed: worth a little more than its pips
        if r == GOLD {
            v += 1.0;
        } else if have[r as usize] == 0 {
            v += 1.5;
        }
    }
    if b.corner_market[c] != NOBODY {
        v += 1.0;
    }
    v
}

// Traders and raiders: the wagon heads for the nearest works that takes its cargo (or, empty, any
// works), by move-point cost; a step that brings it closer, a Grain when that's what it takes, a try at a
// raider in the way, or stop
fn drive_choice(g: &Game, p: u8, legal: &[Action]) -> Action {
    let gr = &g.board.graph;
    let pu = p as usize;
    let cargo = g.cargo[pu];
    let target = |c: usize| g.works_at(c).is_some_and(|w| cargo == NOBODY || WORKS[w].1.contains(&cargo));
    // Cost to a target from every corner (Dijkstra, costs 1-4)
    let n = gr.corners();
    let mut dist = vec![u32::MAX; n];
    let mut queue = std::collections::BinaryHeap::new();
    for c in 0..n {
        if target(c) {
            dist[c] = 0;
            queue.push(std::cmp::Reverse((0u32, c)));
        }
    }
    while let Some(std::cmp::Reverse((d, c))) = queue.pop() {
        if d > dist[c] {
            continue;
        }
        for (k, m) in listed(&gr.corner_corners[c]).enumerate() {
            let e = gr.corner_edges[c][k] as usize;
            if !g.board.edge_land[e] {
                continue;
            }
            let cost = g.step_cost(p, e).map_or(u32::MAX, |(mp, _)| mp as u32);
            if cost != u32::MAX && d + cost < dist[m] {
                dist[m] = d + cost;
                queue.push(std::cmp::Reverse((d + cost, m)));
            }
        }
    }
    let here = g.wagon_corner[pu] as usize;
    // At a works with something to do: enter it
    if legal.contains(&Action::EnterWorks) {
        return Action::EnterWorks;
    }
    // A raider by the wagon: try to drive it off
    if let Some(&a) = legal.iter().find(|a| matches!(a, Action::DriveOff(_))) {
        return a;
    }
    let best = legal.iter().filter_map(|a| match a {
        Action::WagonStep(c) if dist[*c as usize] < dist[here] => Some((dist[*c as usize], *a)),
        _ => None,
    }).min_by_key(|x| x.0);
    if let Some((_, a)) = best {
        return a;
    }
    if legal.contains(&Action::Boost) && dist[here] != u32::MAX && dist[here] > 0 && (g.wagon_mp as u32) < 4 && g.hands[pu][2] > 1 {
        return Action::Boost;
    }
    Action::Skip
}

// Raider attack: how much the raiders on hex h hurt p (its buildings there, by how close to conquest)
fn threat(g: &Game, p: u8, h: usize) -> f64 {
    let mine: u32 = g.board.graph.hex_corners[h].iter().filter(|&&c| g.corner_owner[c as usize] == p).map(|&c| g.corner_kind[c as usize] as u32).sum();
    mine as f64 * g.raiders_on.get(h).copied().unwrap_or(0) as f64
}

// ... how much raiders on h would hurt the leader (other than p)
fn leader_on(g: &Game, p: u8, h: usize) -> f64 {
    let leader = (0..g.players).filter(|&o| o != p as usize).max_by_key(|&o| g.renown(o)).unwrap_or(0);
    g.board.graph.hex_corners[h].iter().filter(|&&c| g.corner_owner[c as usize] as usize == leader).map(|&c| g.corner_kind[c as usize] as f64).sum::<f64>() * 0.5
}

// ... a knight on edge e: the raiders it could help drive off by p's buildings (more when it tips the
// balance), and a little for any coastal hex with raiders
fn guard_value(g: &Game, p: u8, e: usize) -> f64 {
    let gr = &g.board.graph;
    let mut v = 0.0;
    for h in listed(&gr.edge_hexes[e]) {
        let r = g.raiders_on.get(h).copied().unwrap_or(0) as usize;
        if r == 0 {
            continue;
        }
        let knights = gr.hex_edges[h].iter().filter(|&&x| g.edge_knight[x as usize] != NOBODY && x as usize != e).count();
        let tips = knights + 1 > r && knights <= r;
        v += threat(g, p, h) + r as f64 * 0.3 + if tips { 2.0 } else { 0.0 };
    }
    v
}

// Merchant trains: what a wagon on edge e is worth to p: +1 for each of p's buildings it gives a
// second wagon (less for others'), a little for p's Path under it (Longest Path)
fn wagon_value(g: &Game, p: u8, e: usize) -> f64 {
    let gr = &g.board.graph;
    let mut v = 0.0;
    for &c in &gr.edge_corners[e] {
        let c = c as usize;
        let o = g.corner_owner[c];
        let wagons = listed(&gr.corner_edges[c]).filter(|&x| g.wagon_on(x)).count();
        if o != NOBODY && wagons == 1 {
            v += if o == p { 1.0 } else { -0.7 };
        }
    }
    if g.edge_owner[e] == p {
        v += 0.5;
    } else if g.edge_owner[e] != NOBODY {
        v -= 0.3;
    }
    v
}

// Pips p collects for each resource
fn production(g: &Game, p: u8) -> [u32; 5] {
    let b = &g.board;
    let mut out = [0; 5];
    for c in 0..g.corner_owner.len() {
        if g.corner_owner[c] != p {
            continue;
        }
        for h in listed(&b.graph.corner_hexes[c]) {
            let r = b.resource[h];
            if r != NOBODY && r != GOLD {
                out[r as usize] += pips(b.number[h]) * g.corner_kind[c] as u32;
            }
        }
    }
    out
}

// Hurting the leader most, never p itself
fn squall_value(g: &Game, p: u8, h: usize) -> f64 {
    if g.board.resource[h] == NOBODY {
        return -1.0;
    }
    let n = pips(g.board.number[h]) as f64;
    let mut v = 0.0;
    for &c in &g.board.graph.hex_corners[h] {
        let o = g.corner_owner[c as usize];
        if o == p {
            return -100.0;
        }
        if (o as usize) < g.players {
            v += n * g.corner_kind[c as usize] as f64 * (1.0 + g.renown(o as usize) as f64 / 5.0);
        }
    }
    v
}

// The pirate: hurting the players with the most ships on its hex, never p itself
fn pirate_value(g: &Game, p: u8, h: usize) -> f64 {
    let mut v = -2.0; // the squall usually hurts more: only worth it with ships to rob
    for &e in &g.board.graph.hex_edges[h] {
        let o = g.edge_owner[e as usize];
        if o == NOBODY || g.edge_kind[e as usize] != SHIP {
            continue;
        }
        if o == p {
            return -100.0;
        }
        v += 3.0 * (1.0 + g.renown(o as usize) as f64 / 5.0);
    }
    v
}

// A spot reached by sea: its value, the island bonus if p has no Hut on that island yet, less distance
fn sea_score(g: &Game, p: u8, c: usize, d: u32) -> f64 {
    let region = g.board.corner_region[c];
    let new_island = region < 16 && g.islands_reached[p as usize] & (1 << region) == 0;
    let bonus = if new_island { 3.0 * g.settings().sea_island_bonus as f64 } else { 0.0 };
    spot_value(g, p, c) + bonus - 2.0 * d as f64
}

// The best free spot p can reach by building ships along free sea edges from its coastal buildings
// and ships (never past another player's building, never by the pirate): (corner, ships needed, the
// first ship to build)
fn reachable_by_sea(g: &Game, p: u8) -> Option<(usize, u32, Option<usize>)> {
    let gr = &g.board.graph;
    let corners = gr.corners();
    let mut dist = vec![u32::MAX; corners];
    let mut first: Vec<Option<usize>> = vec![None; corners];
    let mut queue = std::collections::VecDeque::new();
    for c in 0..corners {
        let own_ship = listed(&gr.corner_edges[c]).any(|e| g.edge_owner[e] == p && g.edge_kind[e] == SHIP);
        let mine = g.corner_owner[c] == p || (g.corner_owner[c] == NOBODY && own_ship);
        if mine && listed(&gr.corner_edges[c]).any(|e| g.board.edge_sea[e]) {
            dist[c] = 0;
            queue.push_back(c);
        }
    }
    while let Some(c) = queue.pop_front() {
        if g.corner_owner[c] != NOBODY && g.corner_owner[c] != p {
            continue; // no ship past another player's building
        }
        for (k, n) in listed(&gr.corner_corners[c]).enumerate() {
            let e = gr.corner_edges[c][k] as usize;
            if dist[n] != u32::MAX || !g.board.edge_sea[e] || g.edge_owner[e] != NOBODY || g.by_pirate(e) {
                continue;
            }
            dist[n] = dist[c] + 1;
            first[n] = if dist[c] == 0 { Some(e) } else { first[c] };
            if dist[n] < 8 {
                queue.push_back(n);
            }
        }
    }
    let mut best: Option<(usize, u32, Option<usize>, f64)> = None;
    for c in 0..corners {
        if dist[c] == u32::MAX || dist[c] == 0 || !g.spaced(c) || !g.hut_allowed(p, c) || g.board.corner_region[c] == crate::island::SEA {
            continue;
        }
        let score = sea_score(g, p, c, dist[c]);
        if best.as_ref().is_none_or(|b| score > b.3) {
            best = Some((c, dist[c], first[c], score));
        }
    }
    best.map(|(c, d, f, _)| (c, d, f))
}

// The Forgotten Tribe: the nearest prize edge by ships (ships needed, the first ship to build)
fn reachable_prize(g: &Game, p: u8) -> Option<(u32, usize)> {
    let gr = &g.board.graph;
    let corners = gr.corners();
    let mut dist = vec![u32::MAX; corners];
    let mut first: Vec<Option<usize>> = vec![None; corners];
    let mut queue = std::collections::VecDeque::new();
    for c in 0..corners {
        let own_ship = listed(&gr.corner_edges[c]).any(|e| g.edge_owner[e] == p && g.edge_kind[e] == SHIP);
        if g.corner_owner[c] == p || (g.corner_owner[c] == NOBODY && own_ship) {
            dist[c] = 0;
            queue.push_back(c);
        }
    }
    while let Some(c) = queue.pop_front() {
        if g.corner_owner[c] != NOBODY && g.corner_owner[c] != p {
            continue;
        }
        for (k, n) in listed(&gr.corner_corners[c]).enumerate() {
            let e = gr.corner_edges[c][k] as usize;
            if !g.board.edge_sea[e] || g.edge_owner[e] != NOBODY || g.by_pirate(e) {
                continue;
            }
            let via = if dist[c] == 0 { e } else { first[c].unwrap() };
            if g.prizes[e] != 0 {
                return Some((dist[c] + 1, via));
            }
            if dist[n] == u32::MAX {
                dist[n] = dist[c] + 1;
                first[n] = Some(via);
                queue.push_back(n);
            }
        }
    }
    None
}

// Cloth: the nearest corner of a village p isn't linked to, by ships from p's coastal buildings and
// ships: (ships needed, the first ship to build)
fn reachable_village(g: &Game, p: u8) -> Option<(u32, usize)> {
    let gr = &g.board.graph;
    let villages = g.villages();
    let unlinked: Vec<usize> = villages.iter().enumerate().filter(|(k, _)| g.village_links[p as usize] & (1 << k) == 0).map(|(_, &h)| h).collect();
    if unlinked.is_empty() {
        return None;
    }
    let target = |c: usize| listed(&gr.corner_hexes[c]).any(|h| unlinked.contains(&h));
    let corners = gr.corners();
    let mut dist = vec![u32::MAX; corners];
    let mut first: Vec<Option<usize>> = vec![None; corners];
    let mut queue = std::collections::VecDeque::new();
    for c in 0..corners {
        let own_ship = listed(&gr.corner_edges[c]).any(|e| g.edge_owner[e] == p && g.edge_kind[e] == SHIP);
        if g.corner_owner[c] == p || (g.corner_owner[c] == NOBODY && own_ship) {
            dist[c] = 0;
            queue.push_back(c);
        }
    }
    while let Some(c) = queue.pop_front() {
        if dist[c] > 0 && target(c) {
            return first[c].map(|e| (dist[c], e));
        }
        if g.corner_owner[c] != NOBODY && g.corner_owner[c] != p {
            continue;
        }
        for (k, n) in listed(&gr.corner_corners[c]).enumerate() {
            let e = gr.corner_edges[c][k] as usize;
            if dist[n] != u32::MAX || !g.board.edge_sea[e] || g.edge_owner[e] != NOBODY || g.by_pirate(e) {
                continue;
            }
            dist[n] = dist[c] + 1;
            first[n] = if dist[c] == 0 { Some(e) } else { first[c] };
            queue.push_back(n);
        }
    }
    None
}

// In setup: the best free spot one step past this edge
fn best_spot_beyond(g: &Game, p: u8, e: usize) -> f64 {
    let gr = &g.board.graph;
    let mut best = 0.0f64;
    for &c in &gr.edge_corners[e] {
        for n in listed(&gr.corner_corners[c as usize]) {
            if g.spaced(n) {
                best = best.max(spot_value(g, p, n));
            }
        }
    }
    best
}

// The best free spot p can reach by building along free edges (a shortest route that doesn't pass
// through other players' buildings), weighing value against distance: (corner, edges needed, the
// first edge to build). Distance 0: buildable now.
fn reachable_spot(g: &Game, p: u8) -> Option<(usize, u32, Option<usize>)> {
    let gr = &g.board.graph;
    let corners = gr.corners();
    let mut dist = vec![u32::MAX; corners];
    let mut first: Vec<Option<usize>> = vec![None; corners];
    let mut queue = std::collections::VecDeque::new();
    for c in 0..corners {
        let mine = g.corner_owner[c] == p || (g.corner_owner[c] == NOBODY && listed(&gr.corner_edges[c]).any(|e| g.edge_owner[e] == p));
        if mine {
            dist[c] = 0;
            queue.push_back(c);
        }
    }
    if g.pieces[p as usize][P_PATH] == 0 {
        queue.clear(); // no Paths left: only spots already connected
    }
    while let Some(c) = queue.pop_front() {
        if g.corner_owner[c] != NOBODY && g.corner_owner[c] != p {
            continue; // can't build through another player's building
        }
        for (k, n) in listed(&gr.corner_corners[c]).enumerate() {
            if dist[n] != u32::MAX {
                continue;
            }
            let e = gr.corner_edges[c][k] as usize;
            if g.edge_owner[e] != NOBODY || !g.board.edge_land[e] {
                continue;
            }
            dist[n] = dist[c] + 1;
            first[n] = if dist[c] == 0 { Some(e) } else { first[c] };
            if dist[n] < 6 {
                queue.push_back(n);
            }
        }
    }
    let mut best: Option<(usize, u32, Option<usize>, f64)> = None;
    for c in 0..corners {
        // (A corner by a damaged Path takes no Hut until it's repaired: event cards)
        if dist[c] == u32::MAX || !g.spaced(c) || !g.hut_allowed(p, c) {
            continue;
        }
        let connected = listed(&gr.corner_edges[c]).any(|e| g.edge_owner[e] == p);
        let d = if connected { 0 } else { dist[c] };
        if d == 0 && !connected {
            continue;
        }
        let score = spot_value(g, p, c) - 2.0 * d as f64;
        if best.as_ref().is_none_or(|b| score > b.3) {
            best = Some((c, d, first[c], score));
        }
    }
    best.map(|(c, d, f, _)| (c, d, f))
}
