use anchor_lang::prelude::*;
use anchor_spl::token::{self, Burn, MintTo, Token};
use anchor_spl::token_interface::{Mint as InterfaceMint, TokenAccount as InterfaceTokenAccount};

declare_id!("DfTrKhvQqbgKXNv3WW9iQDCjSjQny4SgudEpZAnWnpwU");

#[program]
pub mod liquid_staking {
    use super::*;

    pub fn initialize_pool(
        ctx: Context<InitializePool>,
        fee_rate: u16,
        minimum_stake: u64,
        interest_rate: u16, // Basis points (100 = 1%)
        max_ltv: u16, // Basis points (5000 = 50%)
    ) -> Result<()> {
        require!(fee_rate <= 900, ErrorCode::FeeTooHigh);
        require!(minimum_stake > 0, ErrorCode::InvalidMinimumStake);
        require!(interest_rate <= 500, ErrorCode::InterestRateTooHigh); // Max 5%
        require!(max_ltv <= 8000, ErrorCode::MaxLTVTooHigh); // Max 80%

        let pool = &mut ctx.accounts.pool;
        pool.authority = ctx.accounts.authority.key();
        pool.total_staked = 0;
        pool.total_liquid_tokens = 0;
        pool.fee_rate = fee_rate;
        pool.minimum_stake = minimum_stake;
        pool.liquid_token_mint = ctx.accounts.liquid_token_mint.key();
        pool.interest_rate = interest_rate;
        pool.max_ltv = max_ltv;
        pool.last_interest_update = Clock::get()?.unix_timestamp;
        pool.accumulated_interest = 0;
        pool.bump = ctx.bumps.pool;

        msg!("Pool initialized with fee: {}, interest: {}, max LTV: {}", fee_rate, interest_rate, max_ltv);
        Ok(())
    }

    pub fn stake(ctx: Context<Stake>, amount: u64) -> Result<()> {
        require!(amount > 0, ErrorCode::InvalidAmount);
        require!(amount >= ctx.accounts.pool.minimum_stake, ErrorCode::BelowMinimumStake);

        let pool = &mut ctx.accounts.pool;
        update_interest(pool)?;

        let liquid_tokens_to_mint = if pool.total_staked == 0 {
            amount
        } else {
            (amount as u128)
                .checked_mul(pool.total_liquid_tokens as u128)
                .unwrap()
                .checked_div(pool.total_staked as u128)
                .unwrap() as u64
        };

        require!(liquid_tokens_to_mint > 0, ErrorCode::InsufficientLiquidTokens);

        let cpi_context = CpiContext::new(
            ctx.accounts.system_program.to_account_info(),
            anchor_lang::system_program::Transfer {
                from: ctx.accounts.user.to_account_info(),
                to: pool.to_account_info(),
            },
        );
        anchor_lang::system_program::transfer(cpi_context, amount)?;

        let seeds = &[b"pool".as_ref(), &[pool.bump]];
        let signer = &[&seeds[..]];

        let cpi_accounts = MintTo {
            mint: ctx.accounts.liquid_token_mint.to_account_info(),
            to: ctx.accounts.user_liquid_token_account.to_account_info(),
            authority: pool.to_account_info(),
        };
        let cpi_ctx = CpiContext::new_with_signer(ctx.accounts.token_program.to_account_info(), cpi_accounts, signer);
        token::mint_to(cpi_ctx, liquid_tokens_to_mint)?;

        pool.total_staked = pool.total_staked.checked_add(amount).unwrap();
        pool.total_liquid_tokens = pool.total_liquid_tokens.checked_add(liquid_tokens_to_mint).unwrap();

        emit!(StakeEvent {
            user: ctx.accounts.user.key(),
            amount,
            liquid_tokens_minted: liquid_tokens_to_mint,
            total_staked: pool.total_staked,
        });

        msg!("Staked {} SOL, minted {} liquid tokens", amount, liquid_tokens_to_mint);
        Ok(())
    }

    pub fn unstake(ctx: Context<Unstake>, liquid_token_amount: u64) -> Result<()> {
        require!(liquid_token_amount > 0, ErrorCode::InvalidAmount);

        let pool = &mut ctx.accounts.pool;
        update_interest(pool)?;
        require!(pool.total_liquid_tokens > 0, ErrorCode::NoLiquidityAvailable);

        let sol_to_withdraw = (liquid_token_amount as u128)
            .checked_mul(pool.total_staked as u128)
            .unwrap()
            .checked_div(pool.total_liquid_tokens as u128)
            .unwrap() as u64;

        require!(sol_to_withdraw > 0, ErrorCode::InsufficientWithdrawal);

        let fee = (sol_to_withdraw as u128)
            .checked_mul(pool.fee_rate as u128)
            .unwrap()
            .checked_div(10000)
            .unwrap() as u64;
        let net_withdrawal = sol_to_withdraw.checked_sub(fee).unwrap();

        let cpi_accounts = Burn {
            mint: ctx.accounts.liquid_token_mint.to_account_info(),
            from: ctx.accounts.user_liquid_token_account.to_account_info(),
            authority: ctx.accounts.user.to_account_info(),
        };
        let cpi_ctx = CpiContext::new(ctx.accounts.token_program.to_account_info(), cpi_accounts);
        token::burn(cpi_ctx, liquid_token_amount)?;

        **pool.to_account_info().try_borrow_mut_lamports()? -= net_withdrawal;
        **ctx.accounts.user.to_account_info().try_borrow_mut_lamports()? += net_withdrawal;

        pool.total_staked = pool.total_staked.checked_sub(sol_to_withdraw).unwrap();
        pool.total_liquid_tokens = pool.total_liquid_tokens.checked_sub(liquid_token_amount).unwrap();

        emit!(UnstakeEvent {
            user: ctx.accounts.user.key(),
            liquid_tokens_burned: liquid_token_amount,
            sol_withdrawn: net_withdrawal,
            fee,
            total_staked: pool.total_staked,
        });

        msg!("Unstaked {} liquid tokens for {} SOL (fee: {})", liquid_token_amount, net_withdrawal, fee);
        Ok(())
    }

    pub fn add_rewards(ctx: Context<AddRewards>, amount: u64) -> Result<()> {
        require!(amount > 0, ErrorCode::InvalidAmount);

        let pool = &mut ctx.accounts.pool;
        update_interest(pool)?;

        let cpi_context = CpiContext::new(
            ctx.accounts.system_program.to_account_info(),
            anchor_lang::system_program::Transfer {
                from: ctx.accounts.authority.to_account_info(),
                to: pool.to_account_info(),
            },
        );
        anchor_lang::system_program::transfer(cpi_context, amount)?;

        pool.total_staked = pool.total_staked.checked_add(amount).unwrap();

        emit!(RewardsAddedEvent {
            amount,
            total_staked: pool.total_staked,
        });

        msg!("Added {} SOL rewards, total staked: {}", amount, pool.total_staked);
        Ok(())
    }

    pub fn claim_rewards(ctx: Context<ClaimRewards>) -> Result<()> {
        let pool = &mut ctx.accounts.pool;
        update_interest(pool)?;

        let user_vault = &mut ctx.accounts.user_vault;
        let user_tokens = ctx.accounts.user_liquid_token_account.amount;
        require!(user_tokens > 0, ErrorCode::NoLiquidTokens);

        let user_share = (user_tokens as u128)
            .checked_mul(pool.accumulated_interest as u128)
            .unwrap()
            .checked_div(pool.total_liquid_tokens as u128)
            .unwrap() as u64;

        require!(user_share > 0, ErrorCode::NoRewardsAvailable);

        **pool.to_account_info().try_borrow_mut_lamports()? -= user_share;
        **ctx.accounts.user.to_account_info().try_borrow_mut_lamports()? += user_share;

        pool.accumulated_interest = pool.accumulated_interest.checked_sub(user_share).unwrap();
        user_vault.last_claimed = Clock::get()?.unix_timestamp;

        emit!(RewardsClaimedEvent {
            user: ctx.accounts.user.key(),
            amount: user_share,
        });

        msg!("Claimed {} SOL rewards for user", user_share);
        Ok(())
    }

    pub fn borrow(ctx: Context<Borrow>, amount: u64) -> Result<()> {
        require!(amount > 0, ErrorCode::InvalidAmount);

        let pool = &mut ctx.accounts.pool;
        let user_vault = &mut ctx.accounts.user_vault;
        update_interest(pool)?;

        let user_collateral = ctx.accounts.user_liquid_token_account.amount;
        let collateral_value = (user_collateral as u128)
            .checked_mul(pool.total_staked as u128)
            .unwrap()
            .checked_div(pool.total_liquid_tokens as u128)
            .unwrap() as u64;

        let max_borrow = (collateral_value as u128)
            .checked_mul(pool.max_ltv as u128)
            .unwrap()
            .checked_div(10000)
            .unwrap() as u64;

        require!(amount <= max_borrow, ErrorCode::ExceedsMaxLTV);
        require!(amount <= pool.total_staked, ErrorCode::InsufficientPoolFunds);

        user_vault.borrowed_amount = user_vault.borrowed_amount.checked_add(amount).unwrap();
        user_vault.collateral_amount = user_collateral;

        **pool.to_account_info().try_borrow_mut_lamports()? -= amount;
        **ctx.accounts.user.to_account_info().try_borrow_mut_lamports()? += amount;

        emit!(BorrowEvent {
            user: ctx.accounts.user.key(),
            amount,
            collateral: user_collateral,
        });

        msg!("Borrowed {} SOL against {} liquid tokens", amount, user_collateral);
        Ok(())
    }

    pub fn repay(ctx: Context<Repay>, amount: u64) -> Result<()> {
        require!(amount > 0, ErrorCode::InvalidAmount);

        let pool = &mut ctx.accounts.pool;
        let user_vault = &mut ctx.accounts.user_vault;
        update_interest(pool)?;

        require!(amount <= user_vault.borrowed_amount, ErrorCode::InvalidRepayAmount);

        let cpi_context = CpiContext::new(
            ctx.accounts.system_program.to_account_info(),
            anchor_lang::system_program::Transfer {
                from: ctx.accounts.user.to_account_info(),
                to: pool.to_account_info(),
            },
        );
        anchor_lang::system_program::transfer(cpi_context, amount)?;

        user_vault.borrowed_amount = user_vault.borrowed_amount.checked_sub(amount).unwrap();

        emit!(RepayEvent {
            user: ctx.accounts.user.key(),
            amount,
        });

        msg!("Repaid {} SOL", amount);
        Ok(())
    }

    pub fn leverage_long(ctx: Context<LeverageLong>, borrow_amount: u64) -> Result<()> {
        require!(borrow_amount > 0, ErrorCode::InvalidAmount);

        let pool = &mut ctx.accounts.pool;
        let user_vault = &mut ctx.accounts.user_vault;
        update_interest(pool)?;

        let user_collateral = ctx.accounts.user_liquid_token_account.amount;
        let collateral_value = (user_collateral as u128)
            .checked_mul(pool.total_staked as u128)
            .unwrap()
            .checked_div(pool.total_liquid_tokens as u128)
            .unwrap() as u64;

        let max_borrow = (collateral_value as u128)
            .checked_mul(pool.max_ltv as u128)
            .unwrap()
            .checked_div(10000)
            .unwrap() as u64;

        require!(borrow_amount <= max_borrow, ErrorCode::ExceedsMaxLTV);
        require!(borrow_amount <= pool.total_staked, ErrorCode::InsufficientPoolFunds);

        user_vault.borrowed_amount = user_vault.borrowed_amount.checked_add(borrow_amount).unwrap();
        user_vault.collateral_amount = user_collateral;

        **pool.to_account_info().try_borrow_mut_lamports()? -= borrow_amount;

        let liquid_tokens_to_mint = (borrow_amount as u128)
            .checked_mul(pool.total_liquid_tokens as u128)
            .unwrap()
            .checked_div(pool.total_staked as u128)
            .unwrap() as u64;

        let seeds = &[b"pool".as_ref(), &[pool.bump]];
        let signer = &[&seeds[..]];

        let cpi_accounts = MintTo {
            mint: ctx.accounts.liquid_token_mint.to_account_info(),
            to: ctx.accounts.user_liquid_token_account.to_account_info(),
            authority: pool.to_account_info(),
        };
        let cpi_ctx = CpiContext::new_with_signer(ctx.accounts.token_program.to_account_info(), cpi_accounts, signer);
        token::mint_to(cpi_ctx, liquid_tokens_to_mint)?;

        pool.total_staked = pool.total_staked.checked_add(borrow_amount).unwrap();
        pool.total_liquid_tokens = pool.total_liquid_tokens.checked_add(liquid_tokens_to_mint).unwrap();

        emit!(LeverageLongEvent {
            user: ctx.accounts.user.key(),
            borrow_amount,
            liquid_tokens_minted: liquid_tokens_to_mint,
        });

        msg!("Leveraged {} SOL, minted {} liquid tokens", borrow_amount, liquid_tokens_to_mint);
        Ok(())
    }

    pub fn short(ctx: Context<Short>, liquid_token_amount: u64) -> Result<()> {
        require!(liquid_token_amount > 0, ErrorCode::InvalidAmount);

        let pool = &mut ctx.accounts.pool;
        let user_vault = &mut ctx.accounts.user_vault;
        update_interest(pool)?;

        let user_collateral = ctx.accounts.user_liquid_token_account.amount;
        let collateral_value = (user_collateral as u128)
            .checked_mul(pool.total_staked as u128)
            .unwrap()
            .checked_div(pool.total_liquid_tokens as u128)
            .unwrap() as u64;

        let sol_to_receive = (liquid_token_amount as u128)
            .checked_mul(pool.total_staked as u128)
            .unwrap()
            .checked_div(pool.total_liquid_tokens as u128)
            .unwrap() as u64;

        let max_borrow = (collateral_value as u128)
            .checked_mul(pool.max_ltv as u128)
            .unwrap()
            .checked_div(10000)
            .unwrap() as u64;

        require!(sol_to_receive <= max_borrow, ErrorCode::ExceedsMaxLTV);
        require!(sol_to_receive <= pool.total_staked, ErrorCode::InsufficientPoolFunds);

        user_vault.borrowed_amount = user_vault.borrowed_amount.checked_add(sol_to_receive).unwrap();
        user_vault.collateral_amount = user_collateral;
        user_vault.short_position = user_vault.short_position.checked_add(liquid_token_amount).unwrap();

        let cpi_accounts = MintTo {
            mint: ctx.accounts.liquid_token_mint.to_account_info(),
            to: ctx.accounts.user_liquid_token_account.to_account_info(),
            authority: pool.to_account_info(),
        };
        let seeds = &[b"pool".as_ref(), &[pool.bump]];
        let signer = &[&seeds[..]];
        let cpi_ctx = CpiContext::new_with_signer(ctx.accounts.token_program.to_account_info(), cpi_accounts, signer);
        token::mint_to(cpi_ctx, liquid_token_amount)?;

        **pool.to_account_info().try_borrow_mut_lamports()? -= sol_to_receive;
        **ctx.accounts.user.to_account_info().try_borrow_mut_lamports()? += sol_to_receive;

        pool.total_liquid_tokens = pool.total_liquid_tokens.checked_add(liquid_token_amount).unwrap();

        emit!(ShortEvent {
            user: ctx.accounts.user.key(),
            liquid_token_amount,
            sol_received: sol_to_receive,
        });

        msg!("Shorted {} liquid tokens for {} SOL", liquid_token_amount, sol_to_receive);
        Ok(())
    }

    pub fn get_exchange_rate(ctx: Context<GetExchangeRate>) -> Result<ExchangeRate> {
        let pool = &ctx.accounts.pool;
        update_interest(&mut ctx.accounts.pool.clone())?;

        let rate = if pool.total_liquid_tokens == 0 {
            1_000_000_000
        } else {
            (pool.total_staked as u128)
                .checked_mul(1_000_000_000)
                .unwrap()
                .checked_div(pool.total_liquid_tokens as u128)
                .unwrap() as u64
        };

        Ok(ExchangeRate {
            sol_per_liquid_token: rate,
            total_staked: pool.total_staked,
            total_liquid_tokens: pool.total_liquid_tokens,
        })
    }

    fn update_interest(pool: &mut Account<StakingPool>) -> Result<()> {
        let current_time = Clock::get()?.unix_timestamp;
        let time_diff = (current_time - pool.last_interest_update) as u64;
        if time_diff > 0 {
            let interest = (pool.total_staked as u128)
                .checked_mul(pool.interest_rate as u128)
                .unwrap()
                .checked_mul(time_diff as u128)
                .unwrap()
                .checked_div(31_536_000_000) // Basis points per year (365 days)
                .unwrap() as u64;
            pool.accumulated_interest = pool.accumulated_interest.checked_add(interest).unwrap();
            pool.total_staked = pool.total_staked.checked_add(interest).unwrap();
            pool.last_interest_update = current_time;
        }
        Ok(())
    }
}

#[derive(Accounts)]
pub struct InitializePool<'info> {
    #[account(
        init,
        payer = authority,
        space = 8 + 32 + 8 + 8 + 2 + 8 + 32 + 1 + 2 + 2 + 8 + 8,
        seeds = [b"pool"],
        bump
    )]
    pub pool: Account<'info, StakingPool>,
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(
        init,
        payer = authority,
        mint::decimals = 9,
        mint::authority = pool,
    )]
    pub liquid_token_mint: InterfaceAccount<'info, InterfaceMint>,
    pub system_program: Program<'info, System>,
    pub token_program: Program<'info, Token>,
    pub rent: Sysvar<'info, Rent>,
}

#[derive(Accounts)]
pub struct Stake<'info> {
    #[account(
        mut,
        seeds = [b"pool"],
        bump = pool.bump
    )]
    pub pool: Account<'info, StakingPool>,
    #[account(mut)]
    pub user: Signer<'info>,
    #[account(
        mut,
        constraint = liquid_token_mint.key() == pool.liquid_token_mint
    )]
    pub liquid_token_mint: InterfaceAccount<'info, InterfaceMint>,
    #[account(
        mut,
        constraint = user_liquid_token_account.owner == user.key(),
        constraint = user_liquid_token_account.mint == liquid_token_mint.key()
    )]
    pub user_liquid_token_account: InterfaceAccount<'info, InterfaceTokenAccount>,
    #[account(
        init_if_needed,
        payer = user,
        space = 8 + 32 + 8 + 8 + 8 + 8,
        seeds = [b"vault", user.key().as_ref()],
        bump
    )]
    pub user_vault: Account<'info, UserVault>,
    pub system_program: Program<'info, System>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct Unstake<'info> {
    #[account(
        mut,
        seeds = [b"pool"],
        bump = pool.bump
    )]
    pub pool: Account<'info, StakingPool>,
    #[account(mut)]
    pub user: Signer<'info>,
    #[account(
        mut,
        constraint = liquid_token_mint.key() == pool.liquid_token_mint
    )]
    pub liquid_token_mint: InterfaceAccount<'info, InterfaceMint>,
    #[account(
        mut,
        constraint = user_liquid_token_account.owner == user.key(),
        constraint = user_liquid_token_account.mint == liquid_token_mint.key()
    )]
    pub user_liquid_token_account: InterfaceAccount<'info, InterfaceTokenAccount>,
    #[account(
        mut,
        seeds = [b"vault", user.key().as_ref()],
        bump
    )]
    pub user_vault: Account<'info, UserVault>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct AddRewards<'info> {
    #[account(
        mut,
        seeds = [b"pool"],
        bump = pool.bump
    )]
    pub pool: Account<'info, StakingPool>,
    #[account(
        mut,
        constraint = authority.key() == pool.authority
    )]
    pub authority: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct ClaimRewards<'info> {
    #[account(
        mut,
        seeds = [b"pool"],
        bump = pool.bump
    )]
    pub pool: Account<'info, StakingPool>,
    #[account(mut)]
    pub user: Signer<'info>,
    #[account(
        mut,
        constraint = user_liquid_token_account.owner == user.key(),
        constraint = user_liquid_token_account.mint == pool.liquid_token_mint
    )]
    pub user_liquid_token_account: InterfaceAccount<'info, InterfaceTokenAccount>,
    #[account(
        mut,
        seeds = [b"vault", user.key().as_ref()],
        bump
    )]
    pub user_vault: Account<'info, UserVault>,
}

#[derive(Accounts)]
pub struct Borrow<'info> {
    #[account(
        mut,
        seeds = [b"pool"],
        bump = pool.bump
    )]
    pub pool: Account<'info, StakingPool>,
    #[account(mut)]
    pub user: Signer<'info>,
    #[account(
        mut,
        constraint = user_liquid_token_account.owner == user.key(),
        constraint = user_liquid_token_account.mint == pool.liquid_token_mint
    )]
    pub user_liquid_token_account: InterfaceAccount<'info, InterfaceTokenAccount>,
    #[account(
        init_if_needed,
        payer = user,
        space = 8 + 32 + 8 + 8 + 8 + 8,
        seeds = [b"vault", user.key().as_ref()],
        bump
    )]
    pub user_vault: Account<'info, UserVault>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Repay<'info> {
    #[account(
        mut,
        seeds = [b"pool"],
        bump = pool.bump
    )]
    pub pool: Account<'info, StakingPool>,
    #[account(mut)]
    pub user: Signer<'info>,
    #[account(
        mut,
        seeds = [b"vault", user.key().as_ref()],
        bump
    )]
    pub user_vault: Account<'info, UserVault>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct LeverageLong<'info> {
    #[account(
        mut,
        seeds = [b"pool"],
        bump = pool.bump
    )]
    pub pool: Account<'info, StakingPool>,
    #[account(mut)]
    pub user: Signer<'info>,
    #[account(
        mut,
        constraint = liquid_token_mint.key() == pool.liquid_token_mint
    )]
    pub liquid_token_mint: InterfaceAccount<'info, InterfaceMint>,
    #[account(
        mut,
        constraint = user_liquid_token_account.owner == user.key(),
        constraint = user_liquid_token_account.mint == liquid_token_mint.key()
    )]
    pub user_liquid_token_account: InterfaceAccount<'info, InterfaceTokenAccount>,
    #[account(
        init_if_needed,
        payer = user,
        space = 8 + 32 + 8 + 8 + 8 + 8,
        seeds = [b"vault", user.key().as_ref()],
        bump
    )]
    pub user_vault: Account<'info, UserVault>,
    pub system_program: Program<'info, System>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct Short<'info> {
    #[account(
        mut,
        seeds = [b"pool"],
        bump = pool.bump
    )]
    pub pool: Account<'info, StakingPool>,
    #[account(mut)]
    pub user: Signer<'info>,
    #[account(
        mut,
        constraint = liquid_token_mint.key() == pool.liquid_token_mint
    )]
    pub liquid_token_mint: InterfaceAccount<'info, InterfaceMint>,
    #[account(
        mut,
        constraint = user_liquid_token_account.owner == user.key(),
        constraint = user_liquid_token_account.mint == liquid_token_mint.key()
    )]
    pub user_liquid_token_account: InterfaceAccount<'info, InterfaceTokenAccount>,
    #[account(
        init_if_needed,
        payer = user,
        space = 8 + 32 + 8 + 8 + 8 + 8,
        seeds = [b"vault", user.key().as_ref()],
        bump
    )]
    pub user_vault: Account<'info, UserVault>,
    pub system_program: Program<'info, System>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct GetExchangeRate<'info> {
    #[account(
        mut,
        seeds = [b"pool"],
        bump = pool.bump
    )]
    pub pool: Account<'info, StakingPool>,
}

#[account]
pub struct StakingPool {
    pub authority: Pubkey,
    pub total_staked: u64,
    pub total_liquid_tokens: u64,
    pub fee_rate: u16,
    pub minimum_stake: u64,
    pub liquid_token_mint: Pubkey,
    pub interest_rate: u16,
    pub max_ltv: u16,
    pub last_interest_update: i64,
    pub accumulated_interest: u64,
    pub bump: u8,
}

#[account]
pub struct UserVault {
    pub user: Pubkey,
    pub borrowed_amount: u64,
    pub collateral_amount: u64,
    pub short_position: u64,
    pub last_claimed: i64,
}

#[derive(AnchorSerialize, AnchorDeserialize)]
pub struct ExchangeRate {
    pub sol_per_liquid_token: u64,
    pub total_staked: u64,
    pub total_liquid_tokens: u64,
}

#[event]
pub struct StakeEvent {
    pub user: Pubkey,
    pub amount: u64,
    pub liquid_tokens_minted: u64,
    pub total_staked: u64,
}

#[event]
pub struct UnstakeEvent {
    pub user: Pubkey,
    pub liquid_tokens_burned: u64,
    pub sol_withdrawn: u64,
    pub fee: u64,
    pub total_staked: u64,
}

#[event]
pub struct RewardsAddedEvent {
    pub amount: u64,
    pub total_staked: u64,
}

#[event]
pub struct RewardsClaimedEvent {
    pub user: Pubkey,
    pub amount: u64,
}

#[event]
pub struct BorrowEvent {
    pub user: Pubkey,
    pub amount: u64,
    pub collateral: u64,
}

#[event]
pub struct RepayEvent {
    pub user: Pubkey,
    pub amount: u64,
}

#[event]
pub struct LeverageLongEvent {
    pub user: Pubkey,
    pub borrow_amount: u64,
    pub liquid_tokens_minted: u64,
}

#[event]
pub struct ShortEvent {
    pub user: Pubkey,
    pub liquid_token_amount: u64,
    pub sol_received: u64,
}

#[error_code]
pub enum ErrorCode {
    #[msg("Fee rate too high (max 10%)")]
    FeeTooHigh,
    #[msg("Invalid minimum stake amount")]
    InvalidMinimumStake,
    #[msg("Invalid amount")]
    InvalidAmount,
    #[msg("Amount below minimum stake")]
    BelowMinimumStake,
    #[msg("Insufficient liquid tokens to mint")]
    InsufficientLiquidTokens,
    #[msg("No liquidity available")]
    NoLiquidityAvailable,
    #[msg("Insufficient withdrawal amount")]
    InsufficientWithdrawal,
    #[msg("Interest rate too high (max 5%)")]
    InterestRateTooHigh,
    #[msg("Max LTV too high (max 80%)")]
    MaxLTVTooHigh,
    #[msg("Exceeds maximum loan-to-value ratio")]
    ExceedsMaxLTV,
    #[msg("Insufficient pool funds")]
    InsufficientPoolFunds,
    #[msg("No liquid tokens held")]
    NoLiquidTokens,
    #[msg("No rewards available")]
    NoRewardsAvailable,
    #[msg("Invalid repay amount")]
    InvalidRepayAmount,
}



