//! Modular `PvP` rating strategies: `Glicko-2` (1v1 & FFA) and `SeasonalPoints`.

use std::f64::consts::PI;

use uuid::Uuid;

use crate::core::models_pvp::{DEFAULT_PVP_RATING, RatingStrategy};

/// `Glicko-2` rating scale conversion constant (`400 / ln(10)`).
const GLICKO2_SCALE: f64 = 173.717_8;

/// Default `Glicko-2` system volatility constraint (`tau`).
const GLICKO2_TAU: f64 = 0.5;

/// Convergence epsilon for Illinois volatility iteration.
const GLICKO2_EPSILON: f64 = 1e-6;

/// Default initial rating deviation (`RD`) for new players.
pub const DEFAULT_RATING_RD: f64 = 350.0;

/// Default initial volatility (`sigma`) for new players.
pub const DEFAULT_RATING_VOLATILITY: f64 = 0.06;

/// Input rating state and match placement for a single participant.
#[derive(Debug, Clone)]
pub struct RatingParticipant {
    pub user_id: Uuid,
    pub rating: f64,
    pub rd: f64,
    pub volatility: f64,
    /// 1-indexed placement (1 = winner; equal placements indicate a tie/draw).
    pub placement: i16,
    pub score: i64,
}

impl RatingParticipant {
    /// Constructs a participant with default `Glicko-2` priors (`1500 / 350 / 0.06`).
    pub const fn with_defaults(user_id: Uuid, placement: i16, score: i64) -> Self {
        Self {
            user_id,
            rating: DEFAULT_PVP_RATING,
            rd: DEFAULT_RATING_RD,
            volatility: DEFAULT_RATING_VOLATILITY,
            placement,
            score,
        }
    }
}

/// Updated rating record produced by a [`RatingStrategy`] calculation.
#[derive(Debug, Clone, PartialEq)]
pub struct RatingOutcome {
    pub user_id: Uuid,
    pub rating_before: f64,
    pub rating_after: f64,
    pub rd_after: f64,
    pub volatility_after: f64,
    pub delta: f64,
}

/// Computes updated ratings for all participants according to the chosen [`RatingStrategy`].
pub fn compute_ratings(
    strategy: RatingStrategy,
    participants: &[RatingParticipant],
) -> Vec<RatingOutcome> {
    match strategy {
        RatingStrategy::Glicko21v1 | RatingStrategy::Glicko2Ffa | RatingStrategy::OpenskillTeam => {
            compute_glicko2_group(participants)
        }
        RatingStrategy::SeasonalPoints => compute_seasonal_points(participants),
    }
}

/// Computes `Glicko-2` updates for 2-player 1v1 or N-player FFA matches via pairwise outcomes.
pub fn compute_glicko2_group(participants: &[RatingParticipant]) -> Vec<RatingOutcome> {
    if participants.len() < 2 {
        return participants
            .iter()
            .map(|p| RatingOutcome {
                user_id: p.user_id,
                rating_before: p.rating,
                rating_after: p.rating,
                rd_after: p.rd,
                volatility_after: p.volatility,
                delta: 0.0,
            })
            .collect();
    }

    participants
        .iter()
        .enumerate()
        .map(|(idx, player)| {
            let opponents: Vec<(f64, f64, f64)> = participants
                .iter()
                .enumerate()
                .filter(|(other_idx, _)| *other_idx != idx)
                .map(|(_, opp)| {
                    let score = match player.placement.cmp(&opp.placement) {
                        std::cmp::Ordering::Less => 1.0,
                        std::cmp::Ordering::Equal => 0.5,
                        std::cmp::Ordering::Greater => 0.0,
                    };
                    (opp.rating, opp.rd, score)
                })
                .collect();

            let (new_rating, new_rd, new_sigma) = glicko2_update(
                player.rating,
                player.rd,
                player.volatility,
                &opponents,
                GLICKO2_TAU,
            );
            RatingOutcome {
                user_id: player.user_id,
                rating_before: player.rating,
                rating_after: new_rating,
                rd_after: new_rd,
                volatility_after: new_sigma,
                delta: new_rating - player.rating,
            }
        })
        .collect()
}

/// Computes placement-weighted seasonal points (`+30` win, `+10` draw/top-half, `+5` participation).
pub fn compute_seasonal_points(participants: &[RatingParticipant]) -> Vec<RatingOutcome> {
    let min_placement = participants.iter().map(|p| p.placement).min().unwrap_or(1);
    let winner_count = participants
        .iter()
        .filter(|p| p.placement == min_placement)
        .count();

    participants
        .iter()
        .map(|p| {
            let delta = if p.placement == min_placement && winner_count == 1 {
                30.0
            } else if p.placement == min_placement {
                10.0
            } else {
                5.0
            };
            let rating_after = (p.rating + delta).max(0.0);
            RatingOutcome {
                user_id: p.user_id,
                rating_before: p.rating,
                rating_after,
                rd_after: p.rd,
                volatility_after: p.volatility,
                delta: rating_after - p.rating,
            }
        })
        .collect()
}

fn g_func(phi: f64) -> f64 {
    1.0 / (1.0 + (3.0 * phi * phi) / (PI * PI)).sqrt()
}

fn e_func(mu: f64, mu_j: f64, phi_j: f64) -> f64 {
    1.0 / (1.0 + (-g_func(phi_j) * (mu - mu_j)).exp())
}

/// Core Mark Glickman `Glicko-2` single-period rating update.
fn glicko2_update(
    rating: f64,
    rd: f64,
    sigma: f64,
    opponents: &[(f64, f64, f64)],
    tau: f64,
) -> (f64, f64, f64) {
    if opponents.is_empty() {
        return (rating, rd, sigma);
    }

    let mu = (rating - DEFAULT_PVP_RATING) / GLICKO2_SCALE;
    let phi = (rd.max(30.0)) / GLICKO2_SCALE;
    let safe_sigma = sigma.clamp(0.01, 0.25);

    let mut v_inv = 0.0;
    let mut delta_sum = 0.0;

    for &(opp_rating, opp_rd, score) in opponents {
        let mu_j = (opp_rating - DEFAULT_PVP_RATING) / GLICKO2_SCALE;
        let phi_j = (opp_rd.max(30.0)) / GLICKO2_SCALE;
        let g = g_func(phi_j);
        let e = e_func(mu, mu_j, phi_j);
        v_inv += g * g * e * (1.0 - e);
        delta_sum += g * (score - e);
    }

    if v_inv <= f64::EPSILON {
        return (rating, rd, safe_sigma);
    }

    let v = 1.0 / v_inv;
    let delta = v * delta_sum;

    // Step 5: Compute new volatility sigma' via Illinois algorithm.
    let a = (safe_sigma * safe_sigma).ln();
    let f = |x: f64| -> f64 {
        let ex = x.exp();
        let num = ex * (delta * delta - phi * phi - v - ex);
        let den = 2.0 * (phi * phi + v + ex).powi(2);
        (num / den) - ((x - a) / (tau * tau))
    };

    let mut big_a = a;
    let mut big_b = if delta * delta > phi * phi + v {
        (delta * delta - phi * phi - v).ln()
    } else {
        let mut k = 1.0;
        while f(a - k * tau) < 0.0 && k < 100.0 {
            k += 1.0;
        }
        a - k * tau
    };

    let mut f_a = f(big_a);
    let mut f_b = f(big_b);

    for _ in 0..64 {
        if (big_b - big_a).abs() <= GLICKO2_EPSILON {
            break;
        }
        let denom = f_b - f_a;
        if denom.abs() <= f64::EPSILON {
            break;
        }
        let big_c = big_a + (big_a - big_b) * f_a / denom;
        let f_c = f(big_c);
        if f_c * f_b <= 0.0 {
            big_a = big_b;
            f_a = f_b;
        } else {
            f_a *= 0.5;
        }
        big_b = big_c;
        f_b = f_c;
    }

    let new_sigma = (big_a / 2.0).exp().clamp(0.01, 0.25);
    let phi_star = (phi * phi + new_sigma * new_sigma).sqrt();
    let new_phi = 1.0 / ((1.0 / (phi_star * phi_star)) + (1.0 / v)).sqrt();
    let new_mu = mu + (new_phi * new_phi) * delta_sum;

    let new_rating = (GLICKO2_SCALE * new_mu + DEFAULT_PVP_RATING).clamp(100.0, 4000.0);
    let new_rd = (GLICKO2_SCALE * new_phi).clamp(30.0, 350.0);
    (new_rating, new_rd, new_sigma)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn glicko2_1v1_winner_gains_and_loser_loses_rating_with_rd_shrink() {
        let winner_id = Uuid::now_v7();
        let loser_id = Uuid::now_v7();
        let outcomes = compute_ratings(
            RatingStrategy::Glicko21v1,
            &[
                RatingParticipant::with_defaults(winner_id, 1, 1),
                RatingParticipant::with_defaults(loser_id, 2, 0),
            ],
        );
        assert_eq!(outcomes.len(), 2);
        let win_out = &outcomes[0];
        let lose_out = &outcomes[1];
        assert!(win_out.rating_after > DEFAULT_PVP_RATING);
        assert!(lose_out.rating_after < DEFAULT_PVP_RATING);
        assert!((win_out.delta + lose_out.delta).abs() < 1e-6);
        assert!(win_out.rd_after < DEFAULT_RATING_RD);
    }

    #[test]
    fn glicko2_draw_between_equal_players_keeps_rating_steady() {
        let a = Uuid::now_v7();
        let b = Uuid::now_v7();
        let outcomes = compute_ratings(
            RatingStrategy::Glicko21v1,
            &[
                RatingParticipant::with_defaults(a, 1, 0),
                RatingParticipant::with_defaults(b, 1, 0),
            ],
        );
        assert!(outcomes[0].delta.abs() < 1e-6);
        assert!(outcomes[1].delta.abs() < 1e-6);
    }

    #[test]
    fn glicko2_ffa_orders_three_players_monotonically() {
        let p1 = Uuid::now_v7();
        let p2 = Uuid::now_v7();
        let p3 = Uuid::now_v7();
        let outcomes = compute_ratings(
            RatingStrategy::Glicko2Ffa,
            &[
                RatingParticipant::with_defaults(p1, 1, 100),
                RatingParticipant::with_defaults(p2, 2, 50),
                RatingParticipant::with_defaults(p3, 3, 10),
            ],
        );
        assert!(outcomes[0].rating_after > outcomes[1].rating_after);
        assert!(outcomes[1].rating_after > outcomes[2].rating_after);
    }

    #[test]
    fn seasonal_points_awards_winner_and_participation() {
        let p1 = Uuid::now_v7();
        let p2 = Uuid::now_v7();
        let outcomes = compute_ratings(
            RatingStrategy::SeasonalPoints,
            &[
                RatingParticipant::with_defaults(p1, 1, 1),
                RatingParticipant::with_defaults(p2, 2, 0),
            ],
        );
        assert!((outcomes[0].delta - 30.0).abs() < f64::EPSILON);
        assert!((outcomes[1].delta - 5.0).abs() < f64::EPSILON);
    }
}
