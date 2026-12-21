use std::cmp::Ordering;
use std::f64::consts::PI;

use serde::{Deserialize, Serialize};

use crate::error::GameCoreError;

/// Glicko-2 internal scaling factor (Mark Glickman, 2022).
const GLICKO2_SCALE: f64 = 173.7178;

/// Default starting rating for unrated players.
pub const DEFAULT_RATING: f64 = 1500.0;

/// Default starting rating deviation (RD) for unrated players.
pub const DEFAULT_RD: f64 = 350.0;

/// Default starting volatility (`sigma`) for unrated players.
pub const DEFAULT_VOLATILITY: f64 = 0.06;

/// Default system constant (`tau`) controlling volatility responsiveness.
pub const DEFAULT_TAU: f64 = 0.5;

/// Minimum rating deviation clamp preventing over-confident lock-in.
pub const DEFAULT_MIN_RD: f64 = 30.0;

/// Maximum rating deviation clamp (also the initial RD).
pub const DEFAULT_MAX_RD: f64 = DEFAULT_RD;

const CONVERGENCE_TOLERANCE: f64 = 1e-6;
const MAX_ILLINOIS_ITERATIONS: usize = 100;

/// Declarative rating strategy configured per game mode in `game.json`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub enum RatingStrategyKind {
    #[serde(rename = "glicko2_1v1")]
    Glicko21v1,
    #[serde(rename = "glicko2_ffa")]
    Glicko2Ffa,
    #[serde(rename = "openskill_team")]
    OpenskillTeam,
    #[serde(rename = "seasonal_points")]
    SeasonalPoints,
}

/// Pairwise match outcome score from the perspective of a player.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub enum MatchOutcomeScore {
    Win,
    Draw,
    Loss,
}

impl MatchOutcomeScore {
    /// Returns the numeric Glicko-2 score (`1.0`, `0.5`, or `0.0`).
    pub fn as_f64(self) -> f64 {
        match self {
            Self::Win => 1.0,
            Self::Draw => 0.5,
            Self::Loss => 0.0,
        }
    }

    /// Returns the complementary outcome for the opposing player.
    #[must_use]
    pub fn inverted(self) -> Self {
        match self {
            Self::Win => Self::Loss,
            Self::Draw => Self::Draw,
            Self::Loss => Self::Win,
        }
    }
}

/// Glicko-2 player rating state.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Glicko2Rating {
    pub rating: f64,
    pub rd: f64,
    pub volatility: f64,
}

impl Default for Glicko2Rating {
    fn default() -> Self {
        Self {
            rating: DEFAULT_RATING,
            rd: DEFAULT_RD,
            volatility: DEFAULT_VOLATILITY,
        }
    }
}

impl Glicko2Rating {
    /// Creates a new Glicko-2 rating state.
    pub fn new(rating: f64, rd: f64, volatility: f64) -> Self {
        Self {
            rating,
            rd,
            volatility,
        }
    }

    /// Validates that rating parameters are finite and strictly positive where required.
    pub fn validate(self) -> Result<(), GameCoreError> {
        if !self.rating.is_finite() {
            return Err(GameCoreError::InvalidRatingInput(
                "rating must be finite".to_owned(),
            ));
        }
        if !self.rd.is_finite() || self.rd <= 0.0 {
            return Err(GameCoreError::InvalidRatingInput(
                "rd must be finite and positive".to_owned(),
            ));
        }
        if !self.volatility.is_finite() || self.volatility <= 0.0 {
            return Err(GameCoreError::InvalidRatingInput(
                "volatility must be finite and positive".to_owned(),
            ));
        }
        Ok(())
    }

    fn to_glicko2_scale(self) -> (f64, f64) {
        let mu = (self.rating - DEFAULT_RATING) / GLICKO2_SCALE;
        let phi = self.rd / GLICKO2_SCALE;
        (mu, phi)
    }
}

/// Hyperparameters controlling Glicko-2 updates.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Glicko2Config {
    /// System constant `tau` (typically between `0.3` and `1.2`).
    pub tau: f64,
    /// Lower bound on updated rating deviation.
    pub min_rd: f64,
    /// Upper bound on updated rating deviation.
    pub max_rd: f64,
}

impl Default for Glicko2Config {
    fn default() -> Self {
        Self {
            tau: DEFAULT_TAU,
            min_rd: DEFAULT_MIN_RD,
            max_rd: DEFAULT_MAX_RD,
        }
    }
}

impl Glicko2Config {
    /// Validates configuration parameters.
    pub fn validate(self) -> Result<(), GameCoreError> {
        if !self.tau.is_finite() || self.tau <= 0.0 {
            return Err(GameCoreError::InvalidRatingInput(
                "tau must be finite and positive".to_owned(),
            ));
        }
        if !self.min_rd.is_finite()
            || !self.max_rd.is_finite()
            || self.min_rd <= 0.0
            || self.min_rd > self.max_rd
        {
            return Err(GameCoreError::InvalidRatingInput(
                "min_rd and max_rd must be positive finite values with min_rd <= max_rd".to_owned(),
            ));
        }
        Ok(())
    }
}

/// Updates a player's Glicko-2 rating over a rating period of zero or more matches.
pub fn update_rating_period(
    player: Glicko2Rating,
    matches: &[(Glicko2Rating, MatchOutcomeScore)],
    config: Glicko2Config,
) -> Result<Glicko2Rating, GameCoreError> {
    player.validate()?;
    config.validate()?;
    for (opponent, _) in matches {
        opponent.validate()?;
    }

    let (mu, phi) = player.to_glicko2_scale();

    if matches.is_empty() {
        let phi_star = phi.hypot(player.volatility);
        let new_rd = (GLICKO2_SCALE * phi_star).clamp(config.min_rd, config.max_rd);
        return Ok(Glicko2Rating {
            rating: player.rating,
            rd: new_rd,
            volatility: player.volatility,
        });
    }

    let mut inv_variance = 0.0_f64;
    let mut delta_sum = 0.0_f64;

    for (opponent, score) in matches {
        let (mu_j, phi_j) = opponent.to_glicko2_scale();
        let g_val = g(phi_j);
        let e_val = expected_score(mu, mu_j, phi_j);
        inv_variance += g_val * g_val * e_val * (1.0 - e_val);
        delta_sum += g_val * (score.as_f64() - e_val);
    }

    let variance = 1.0 / inv_variance;
    let delta = variance * delta_sum;

    let new_volatility = solve_new_volatility(phi, player.volatility, variance, delta, config.tau)?;

    let phi_star = phi.hypot(new_volatility);
    let new_phi = 1.0 / (1.0 / (phi_star * phi_star) + 1.0 / variance).sqrt();
    let new_mu = mu + new_phi * new_phi * delta_sum;

    let new_rating = GLICKO2_SCALE * new_mu + DEFAULT_RATING;
    let new_rd = (GLICKO2_SCALE * new_phi).clamp(config.min_rd, config.max_rd);

    Ok(Glicko2Rating {
        rating: new_rating,
        rd: new_rd,
        volatility: new_volatility,
    })
}

/// Updates both players' Glicko-2 ratings simultaneously after a 1v1 match.
pub fn update_1v1(
    player_a: Glicko2Rating,
    player_b: Glicko2Rating,
    outcome_for_a: MatchOutcomeScore,
    config: Glicko2Config,
) -> Result<(Glicko2Rating, Glicko2Rating), GameCoreError> {
    let updated_a = update_rating_period(player_a, &[(player_b, outcome_for_a)], config)?;
    let updated_b =
        update_rating_period(player_b, &[(player_a, outcome_for_a.inverted())], config)?;
    Ok((updated_a, updated_b))
}

/// Updates Glicko-2 ratings for a free-for-all match using pairwise placement decomposition.
///
/// Each entry is `(pre_match_rating, placement)` where a lower `placement` indicates a better
/// finish (e.g. `1` beats `2`, equal placements count as a `Draw`).
pub fn update_ffa(
    entries: &[(Glicko2Rating, u32)],
    config: Glicko2Config,
) -> Result<Vec<Glicko2Rating>, GameCoreError> {
    config.validate()?;
    for (rating, _) in entries {
        rating.validate()?;
    }

    if entries.len() < 2 {
        return Ok(entries.iter().map(|(rating, _)| *rating).collect());
    }

    let mut updated = Vec::with_capacity(entries.len());
    let mut opponents = Vec::with_capacity(entries.len() - 1);

    for (idx, (player_rating, player_place)) in entries.iter().enumerate() {
        opponents.clear();
        for (other_idx, (other_rating, other_place)) in entries.iter().enumerate() {
            if idx == other_idx {
                continue;
            }
            let score = match player_place.cmp(other_place) {
                Ordering::Less => MatchOutcomeScore::Win,
                Ordering::Equal => MatchOutcomeScore::Draw,
                Ordering::Greater => MatchOutcomeScore::Loss,
            };
            opponents.push((*other_rating, score));
        }
        updated.push(update_rating_period(*player_rating, &opponents, config)?);
    }

    Ok(updated)
}

fn g(phi: f64) -> f64 {
    1.0 / (1.0 + 3.0 * phi * phi / (PI * PI)).sqrt()
}

fn expected_score(mu: f64, mu_j: f64, phi_j: f64) -> f64 {
    1.0 / (1.0 + (-g(phi_j) * (mu - mu_j)).exp())
}

fn solve_new_volatility(
    phi: f64,
    sigma: f64,
    variance: f64,
    delta: f64,
    tau: f64,
) -> Result<f64, GameCoreError> {
    let a = (sigma * sigma).ln();
    let phi_sq = phi * phi;
    let delta_sq = delta * delta;
    let tau_sq = tau * tau;

    let f = |x: f64| -> f64 {
        let exp_x = x.exp();
        let denom = phi_sq + variance + exp_x;
        let term1 = exp_x * (delta_sq - phi_sq - variance - exp_x) / (2.0 * denom * denom);
        let term2 = (x - a) / tau_sq;
        term1 - term2
    };

    let mut lower = a;
    let mut upper = if delta_sq > phi_sq + variance {
        (delta_sq - phi_sq - variance).ln()
    } else {
        let mut step = 1_u32;
        loop {
            let candidate = a - f64::from(step) * tau;
            if f(candidate) >= 0.0 {
                break candidate;
            }
            step = step.saturating_add(1);
            if step > 1000 {
                return Err(GameCoreError::Internal(
                    "glicko-2 volatility bracketing did not converge".to_owned(),
                ));
            }
        }
    };

    let mut f_lower = f(lower);
    let mut f_upper = f(upper);

    for _ in 0..MAX_ILLINOIS_ITERATIONS {
        if (upper - lower).abs() <= CONVERGENCE_TOLERANCE {
            break;
        }
        let denom = f_upper - f_lower;
        if denom.abs() < f64::EPSILON {
            break;
        }
        let next = lower + (lower - upper) * f_lower / denom;
        let f_next = f(next);

        if f_next * f_upper <= 0.0 {
            lower = upper;
            f_lower = f_upper;
        } else {
            f_lower *= 0.5;
        }
        upper = next;
        f_upper = f_next;
    }

    let result = (lower / 2.0).exp();
    if !result.is_finite() || result <= 0.0 {
        return Err(GameCoreError::Internal(
            "glicko-2 produced non-finite volatility".to_owned(),
        ));
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_glickman_paper_reference_vector() -> Result<(), Box<dyn std::error::Error>> {
        // Reference example from Mark Glickman, "Example of the Glicko-2 system" (March 22, 2022).
        let player = Glicko2Rating::new(1500.0, 200.0, 0.06);
        let matches = [
            (
                Glicko2Rating::new(1400.0, 30.0, 0.06),
                MatchOutcomeScore::Win,
            ),
            (
                Glicko2Rating::new(1550.0, 100.0, 0.06),
                MatchOutcomeScore::Loss,
            ),
            (
                Glicko2Rating::new(1700.0, 300.0, 0.06),
                MatchOutcomeScore::Loss,
            ),
        ];

        let updated = update_rating_period(player, &matches, Glicko2Config::default())?;

        assert!((updated.rating - 1_464.050_670).abs() < 0.01);
        assert!((updated.rd - 151.516_524).abs() < 0.01);
        assert!((updated.volatility - 0.059_996).abs() < 0.0001);
        Ok(())
    }

    #[test]
    fn inactive_period_increases_rd_without_changing_rating()
    -> Result<(), Box<dyn std::error::Error>> {
        let player = Glicko2Rating::new(1620.0, 120.0, 0.06);
        let updated = update_rating_period(player, &[], Glicko2Config::default())?;

        assert!((updated.rating - player.rating).abs() < f64::EPSILON);
        assert!(updated.rd > player.rd);
        assert!((updated.volatility - player.volatility).abs() < f64::EPSILON);
        Ok(())
    }

    #[test]
    fn update_1v1_is_symmetric_and_directional() -> Result<(), Box<dyn std::error::Error>> {
        let a = Glicko2Rating::default();
        let b = Glicko2Rating::default();
        let cfg = Glicko2Config::default();

        let (a_win, b_loss) = update_1v1(a, b, MatchOutcomeScore::Win, cfg)?;
        assert!(a_win.rating > DEFAULT_RATING);
        assert!(b_loss.rating < DEFAULT_RATING);
        assert!(((a_win.rating - DEFAULT_RATING) + (b_loss.rating - DEFAULT_RATING)).abs() < 1e-6);

        let (a_draw, b_draw) = update_1v1(a, b, MatchOutcomeScore::Draw, cfg)?;
        assert!((a_draw.rating - DEFAULT_RATING).abs() < 1e-6);
        assert!((b_draw.rating - DEFAULT_RATING).abs() < 1e-6);
        assert!(a_draw.rd < a.rd);
        Ok(())
    }

    #[test]
    fn update_ffa_orders_placements_and_handles_ties() -> Result<(), Box<dyn std::error::Error>> {
        let base = Glicko2Rating::default();
        let entries = [(base, 1), (base, 2), (base, 2), (base, 4)];
        let results = update_ffa(&entries, Glicko2Config::default())?;

        assert_eq!(results.len(), 4);
        assert!(results[0].rating > results[1].rating);
        assert!((results[1].rating - results[2].rating).abs() < 1e-9);
        assert!(results[2].rating > results[3].rating);
        Ok(())
    }

    #[test]
    fn rejects_invalid_rating_or_config_inputs() {
        let bad_rd = Glicko2Rating::new(1500.0, 0.0, 0.06);
        assert!(matches!(
            update_rating_period(bad_rd, &[], Glicko2Config::default()),
            Err(GameCoreError::InvalidRatingInput(_))
        ));

        let nan_rating = Glicko2Rating::new(f64::NAN, 200.0, 0.06);
        assert!(matches!(
            update_rating_period(nan_rating, &[], Glicko2Config::default()),
            Err(GameCoreError::InvalidRatingInput(_))
        ));

        let bad_cfg = Glicko2Config {
            tau: -0.5,
            ..Glicko2Config::default()
        };
        assert!(matches!(
            update_rating_period(Glicko2Rating::default(), &[], bad_cfg),
            Err(GameCoreError::InvalidRatingInput(_))
        ));
    }

    #[test]
    fn rating_strategy_kind_serializes_to_manifest_names() -> Result<(), Box<dyn std::error::Error>>
    {
        assert_eq!(
            serde_json::to_string(&RatingStrategyKind::Glicko21v1)?,
            "\"glicko2_1v1\""
        );
        assert_eq!(
            serde_json::to_string(&RatingStrategyKind::Glicko2Ffa)?,
            "\"glicko2_ffa\""
        );
        assert_eq!(
            serde_json::to_string(&RatingStrategyKind::OpenskillTeam)?,
            "\"openskill_team\""
        );
        assert_eq!(
            serde_json::to_string(&RatingStrategyKind::SeasonalPoints)?,
            "\"seasonal_points\""
        );
        Ok(())
    }
}
