use anchor_lang::prelude::*;
use anchor_spl::token::{self, Burn, Mint, MintTo, Token, TokenAccount};

declare_id!("CTz1xvxZ4w2x1HkcrjwFRD3TvgqWeyQ4Ln8DYAMStFUp");

#[program]
pub mod liquid_staking {
    use super::*;

    pub fn initialize_pool(
        ctx: Context<InitializePool>,
        fee_rate: u16, // Basis points (100 = 1%)
        minimum_stake: u64,
    ) -> Result<()> {
        require!(fee_rate <= 1000, ErrorCode::FeeTooHigh); // Max 10%
        require!(minimum_stake > 0, ErrorCode::InvalidMinimumStake);

        let pool = &mut ctx.accounts.pool;
        pool.authority = ctx.accounts.authority.key();
        pool.total_staked = 0;
        pool.total_liquid_tokens = 0;
        pool.fee_rate = fee_rate;
        pool.minimum_stake = minimum_stake;
        pool.liquid_token_mint = ctx.accounts.liquid_token_mint.key();
        pool.bump = ctx.bumps.pool;

        msg!("Pool initialized with fee rate: {} basis points", fee_rate);
        Ok(())
    }

    pub fn stake(ctx: Context<Stake>, amount: u64) -> Result<()> {
        require!(amount > 0, ErrorCode::InvalidAmount);
        require!(
            amount >= ctx.accounts.pool.minimum_stake,
            ErrorCode::BelowMinimumStake
        );

        // Calculate liquid tokens to mint before borrowing mutably
        let liquid_tokens_to_mint = if ctx.accounts.pool.total_staked == 0 {
            amount // 1:1 ratio for first staker
        } else {
            (amount as u128)
                .checked_mul(ctx.accounts.pool.total_liquid_tokens as u128)
                .unwrap()
                .checked_div(ctx.accounts.pool.total_staked as u128)
                .unwrap() as u64
        };

        require!(
            liquid_tokens_to_mint > 0,
            ErrorCode::InsufficientLiquidTokens
        );

        // Get bump before borrowing mutably
        let pool_bump = ctx.accounts.pool.bump;

        // Transfer SOL to pool
        let cpi_context = CpiContext::new(
            ctx.accounts.system_program.to_account_info(),
            anchor_lang::system_program::Transfer {
                from: ctx.accounts.user.to_account_info(),
                to: ctx.accounts.pool.to_account_info(),
            },
        );
        anchor_lang::system_program::transfer(cpi_context, amount)?;

        // Mint liquid tokens to user
        let seeds = &[
            b"pool".as_ref(),
            ctx.accounts.pool.authority.as_ref(),
            &[pool_bump],
        ];
        let signer = &[&seeds[..]];

        let cpi_accounts = MintTo {
            mint: ctx.accounts.liquid_token_mint.to_account_info(),
            to: ctx.accounts.user_liquid_token_account.to_account_info(),
            authority: ctx.accounts.pool.to_account_info(),
        };
        let cpi_program = ctx.accounts.token_program.to_account_info();
        let cpi_ctx = CpiContext::new_with_signer(cpi_program, cpi_accounts, signer);

        token::mint_to(cpi_ctx, liquid_tokens_to_mint)?;

        // Now borrow mutably to update state
        let pool = &mut ctx.accounts.pool;
        pool.total_staked = pool.total_staked.checked_add(amount).unwrap();
        pool.total_liquid_tokens = pool
            .total_liquid_tokens
            .checked_add(liquid_tokens_to_mint)
            .unwrap();

        emit!(StakeEvent {
            user: ctx.accounts.user.key(),
            amount,
            liquid_tokens_minted: liquid_tokens_to_mint,
            total_staked: pool.total_staked,
        });

        msg!(
            "Staked {} SOL, minted {} liquid tokens",
            amount,
            liquid_tokens_to_mint
        );
        Ok(())
    }

    pub fn unstake(ctx: Context<Unstake>, liquid_token_amount: u64) -> Result<()> {
        require!(liquid_token_amount > 0, ErrorCode::InvalidAmount);
        require!(
            ctx.accounts.pool.total_liquid_tokens > 0,
            ErrorCode::NoLiquidityAvailable
        );

        // Calculate SOL to withdraw before borrowing mutably
        let sol_to_withdraw = (liquid_token_amount as u128)
            .checked_mul(ctx.accounts.pool.total_staked as u128)
            .unwrap()
            .checked_div(ctx.accounts.pool.total_liquid_tokens as u128)
            .unwrap() as u64;

        require!(sol_to_withdraw > 0, ErrorCode::InsufficientWithdrawal);

        // Calculate fee
        let fee = (sol_to_withdraw as u128)
            .checked_mul(ctx.accounts.pool.fee_rate as u128)
            .unwrap()
            .checked_div(10000)
            .unwrap() as u64;

        let net_withdrawal = sol_to_withdraw.checked_sub(fee).unwrap();

        // Burn liquid tokens
        let cpi_accounts = Burn {
            mint: ctx.accounts.liquid_token_mint.to_account_info(),
            from: ctx.accounts.user_liquid_token_account.to_account_info(),
            authority: ctx.accounts.user.to_account_info(),
        };
        let cpi_program = ctx.accounts.token_program.to_account_info();
        let cpi_ctx = CpiContext::new(cpi_program, cpi_accounts);

        token::burn(cpi_ctx, liquid_token_amount)?;

        // Transfer SOL back to user
        {
            let pool_info = ctx.accounts.pool.to_account_info();
            let user_info = ctx.accounts.user.to_account_info();

            **pool_info.try_borrow_mut_lamports()? -= net_withdrawal;
            **user_info.try_borrow_mut_lamports()? += net_withdrawal;
        }

        // Now borrow mutably to update state
        let pool = &mut ctx.accounts.pool;
        // Only the net amount leaves the pool; the fee remains in the pool
        pool.total_staked = pool.total_staked.checked_sub(net_withdrawal).unwrap();
        pool.total_liquid_tokens = pool
            .total_liquid_tokens
            .checked_sub(liquid_token_amount)
            .unwrap();

        emit!(UnstakeEvent {
            user: ctx.accounts.user.key(),
            liquid_tokens_burned: liquid_token_amount,
            sol_withdrawn: net_withdrawal,
            fee,
            total_staked: pool.total_staked,
        });

        msg!(
            "Unstaked {} liquid tokens for {} SOL (fee: {})",
            liquid_token_amount,
            net_withdrawal,
            fee
        );
        Ok(())
    }

    pub fn add_rewards(ctx: Context<AddRewards>, amount: u64) -> Result<()> {
        require!(amount > 0, ErrorCode::InvalidAmount);

        // Transfer SOL to pool as rewards
        {
            let authority_info = ctx.accounts.authority.to_account_info();
            let pool_info = ctx.accounts.pool.to_account_info();

            let cpi_context = CpiContext::new(
                ctx.accounts.system_program.to_account_info(),
                anchor_lang::system_program::Transfer {
                    from: authority_info,
                    to: pool_info,
                },
            );
            anchor_lang::system_program::transfer(cpi_context, amount)?;
        }

        // Now borrow mutably to update state
        let pool = &mut ctx.accounts.pool;
        pool.total_staked = pool.total_staked.checked_add(amount).unwrap();

        emit!(RewardsAddedEvent {
            amount,
            total_staked: pool.total_staked,
        });

        msg!(
            "Added {} SOL rewards, total staked now: {}",
            amount,
            pool.total_staked
        );
        Ok(())
    }

    pub fn get_exchange_rate(ctx: Context<GetExchangeRate>) -> Result<ExchangeRate> {
        let pool = &ctx.accounts.pool;

        let rate = if pool.total_liquid_tokens == 0 {
            1_000_000_000 // 1:1 ratio in lamports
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
}

#[derive(Accounts)]
pub struct InitializePool<'info> {
    #[account(
        init,
        payer = authority,
        space = 8 + 32 + 8 + 8 + 2 + 8 + 32 + 1,
        seeds = [b"pool", authority.key().as_ref()],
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
    pub liquid_token_mint: Account<'info, Mint>,

    pub system_program: Program<'info, System>,
    pub token_program: Program<'info, Token>,
    pub rent: Sysvar<'info, Rent>,
}

#[derive(Accounts)]
pub struct Stake<'info> {
    #[account(
        mut,
        seeds = [b"pool", pool.authority.as_ref()],
        bump = pool.bump
    )]
    pub pool: Account<'info, StakingPool>,

    #[account(mut)]
    pub user: Signer<'info>,

    #[account(
        mut,
        constraint = liquid_token_mint.key() == pool.liquid_token_mint
    )]
    pub liquid_token_mint: Account<'info, Mint>,

    #[account(
        mut,
        constraint = user_liquid_token_account.owner == user.key(),
        constraint = user_liquid_token_account.mint == liquid_token_mint.key()
    )]
    pub user_liquid_token_account: Account<'info, TokenAccount>,

    pub system_program: Program<'info, System>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct Unstake<'info> {
    #[account(
        mut,
        seeds = [b"pool", pool.authority.as_ref()],
        bump = pool.bump
    )]
    pub pool: Account<'info, StakingPool>,

    #[account(mut)]
    pub user: Signer<'info>,

    #[account(
        mut,
        constraint = liquid_token_mint.key() == pool.liquid_token_mint
    )]
    pub liquid_token_mint: Account<'info, Mint>,

    #[account(
        mut,
        constraint = user_liquid_token_account.owner == user.key(),
        constraint = user_liquid_token_account.mint == liquid_token_mint.key()
    )]
    pub user_liquid_token_account: Account<'info, TokenAccount>,

    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct AddRewards<'info> {
    #[account(
        mut,
        seeds = [b"pool", pool.authority.as_ref()],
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
pub struct GetExchangeRate<'info> {
    #[account(
        seeds = [b"pool", pool.authority.as_ref()],
        bump = pool.bump
    )]
    pub pool: Account<'info, StakingPool>,
}

#[account]
pub struct StakingPool {
    pub authority: Pubkey,
    pub total_staked: u64,
    pub total_liquid_tokens: u64,
    pub fee_rate: u16, // Basis points
    pub minimum_stake: u64,
    pub liquid_token_mint: Pubkey,
    pub bump: u8,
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
}
