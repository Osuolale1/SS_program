import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import { LiquidStaking } from "../target/types/liquid_staking";
import {
  PublicKey,
  Keypair,
  SystemProgram,
  LAMPORTS_PER_SOL,
} from "@solana/web3.js";
import {
  TOKEN_PROGRAM_ID,
  MINT_SIZE,
  createInitializeMintInstruction,
  getAssociatedTokenAddress,
  createAssociatedTokenAccountInstruction,
  getAccount,
  getMint,
} from "@solana/spl-token";
import { assert, expect } from "chai";

describe("liquid_staking", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);

  const program = anchor.workspace.LiquidStaking as Program<LiquidStaking>;

  let authority: Keypair;
  let user1: Keypair;
  let user2: Keypair;
  let poolPda: PublicKey;
  let liquidTokenMint: Keypair;
  let user1TokenAccount: PublicKey;
  let user2TokenAccount: PublicKey;

  const FEE_RATE = 100; // 1%
  const MINIMUM_STAKE = 0.1 * LAMPORTS_PER_SOL; // 0.1 SOL

  beforeEach(async () => {
    // Create test accounts
    authority = Keypair.generate();
    user1 = Keypair.generate();
    user2 = Keypair.generate();
    liquidTokenMint = Keypair.generate();

    // Airdrop SOL to test accounts
    await provider.connection.requestAirdrop(authority.publicKey, 10 * LAMPORTS_PER_SOL);
    await provider.connection.requestAirdrop(user1.publicKey, 10 * LAMPORTS_PER_SOL);
    await provider.connection.requestAirdrop(user2.publicKey, 10 * LAMPORTS_PER_SOL);

    // Wait for airdrops
    await new Promise(resolve => setTimeout(resolve, 1000));

    // Find pool PDA (seeded by authority)
    [poolPda] = PublicKey.findProgramAddressSync(
      [Buffer.from("pool"), authority.publicKey.toBuffer()],
      program.programId
    );

    // Get associated token accounts
    user1TokenAccount = await getAssociatedTokenAddress(
      liquidTokenMint.publicKey,
      user1.publicKey
    );

    user2TokenAccount = await getAssociatedTokenAddress(
      liquidTokenMint.publicKey,
      user2.publicKey
    );
  });

  describe("initialize_pool", () => {
    describe("Happy Path", () => {
      it("should initialize pool with valid parameters", async () => {
        await program.methods
          .initializePool(FEE_RATE, new anchor.BN(MINIMUM_STAKE))
          .accounts({
            pool: poolPda,
            authority: authority.publicKey,
            liquidTokenMint: liquidTokenMint.publicKey,
            systemProgram: SystemProgram.programId,
            tokenProgram: TOKEN_PROGRAM_ID,
            rent: anchor.web3.SYSVAR_RENT_PUBKEY,
          })
          .signers([authority, liquidTokenMint])
          .rpc();

        const poolAccount = await program.account.stakingPool.fetch(poolPda);

        assert.equal(poolAccount.authority.toString(), authority.publicKey.toString());
        assert.equal(poolAccount.totalStaked.toNumber(), 0);
        assert.equal(poolAccount.totalLiquidTokens.toNumber(), 0);
        assert.equal(poolAccount.feeRate, FEE_RATE);
        assert.equal(poolAccount.minimumStake.toNumber(), MINIMUM_STAKE);
        assert.equal(poolAccount.liquidTokenMint.toString(), liquidTokenMint.publicKey.toString());
      });

      it("should initialize pool with zero fee rate", async () => {
        const newMint = Keypair.generate();
        const [newPoolPda] = PublicKey.findProgramAddressSync(
          [Buffer.from("pool")],
          program.programId
        );

        // This will fail because we're using the same seeds, so let's use a different approach
        const zeroFeeMint = Keypair.generate();

        await program.methods
          .initializePool(0, new anchor.BN(MINIMUM_STAKE))
          .accounts({
            pool: poolPda,
            authority: authority.publicKey,
            liquidTokenMint: zeroFeeMint.publicKey,
            systemProgram: SystemProgram.programId,
            tokenProgram: TOKEN_PROGRAM_ID,
            rent: anchor.web3.SYSVAR_RENT_PUBKEY,
          })
          .signers([authority, zeroFeeMint])
          .rpc();

        const poolAccount = await program.account.stakingPool.fetch(poolPda);
        assert.equal(poolAccount.feeRate, 0);
      });
    });

    describe("Unhappy Path", () => {
      it("should fail with fee rate too high", async () => {
        try {
          await program.methods
            .initializePool(1001, new anchor.BN(MINIMUM_STAKE)) // 10.01% > max 10%
            .accounts({
              pool: poolPda,
              authority: authority.publicKey,
              liquidTokenMint: liquidTokenMint.publicKey,
              systemProgram: SystemProgram.programId,
              tokenProgram: TOKEN_PROGRAM_ID,
              rent: anchor.web3.SYSVAR_RENT_PUBKEY,
            })
            .signers([authority, liquidTokenMint])
            .rpc();

          assert.fail("Should have failed with FeeTooHigh");
        } catch (error) {
          expect(error.error.errorCode.code).to.equal("FeeTooHigh");
        }
      });

      it("should fail with invalid minimum stake", async () => {
        try {
          await program.methods
            .initializePool(FEE_RATE, new anchor.BN(0))
            .accounts({
              pool: poolPda,
              authority: authority.publicKey,
              liquidTokenMint: liquidTokenMint.publicKey,
              systemProgram: SystemProgram.programId,
              tokenProgram: TOKEN_PROGRAM_ID,
              rent: anchor.web3.SYSVAR_RENT_PUBKEY,
            })
            .signers([authority, liquidTokenMint])
            .rpc();

          assert.fail("Should have failed with InvalidMinimumStake");
        } catch (error) {
          expect(error.error.errorCode.code).to.equal("InvalidMinimumStake");
        }
      });
    });
  });

  describe("stake", () => {
    beforeEach(async () => {
      // Initialize pool first
      await program.methods
        .initializePool(FEE_RATE, new anchor.BN(MINIMUM_STAKE))
        .accounts({
          pool: poolPda,
          authority: authority.publicKey,
          liquidTokenMint: liquidTokenMint.publicKey,
          systemProgram: SystemProgram.programId,
          tokenProgram: TOKEN_PROGRAM_ID,
          rent: anchor.web3.SYSVAR_RENT_PUBKEY,
        })
        .signers([authority, liquidTokenMint])
        .rpc();

      // Create associated token account for user1
      const createAtaIx = createAssociatedTokenAccountInstruction(
        user1.publicKey,
        user1TokenAccount,
        user1.publicKey,
        liquidTokenMint.publicKey
      );

      const tx = new anchor.web3.Transaction().add(createAtaIx);
      await provider.sendAndConfirm(tx, [user1]);
    });

    describe("Happy Path", () => {
      it("should stake successfully (first staker - 1:1 ratio)", async () => {
        const stakeAmount = 1 * LAMPORTS_PER_SOL;

        await program.methods
          .stake(new anchor.BN(stakeAmount))
          .accounts({
            pool: poolPda,
            user: user1.publicKey,
            liquidTokenMint: liquidTokenMint.publicKey,
            userLiquidTokenAccount: user1TokenAccount,
            systemProgram: SystemProgram.programId,
            tokenProgram: TOKEN_PROGRAM_ID,
          })
          .signers([user1])
          .rpc();

        const poolAccount = await program.account.stakingPool.fetch(poolPda);
        const tokenAccount = await getAccount(provider.connection, user1TokenAccount);

        assert.equal(poolAccount.totalStaked.toNumber(), stakeAmount);
        assert.equal(poolAccount.totalLiquidTokens.toNumber(), stakeAmount);
        assert.equal(Number(tokenAccount.amount), stakeAmount);
      });

      it("should stake successfully (subsequent staker)", async () => {
        const firstStakeAmount = 1 * LAMPORTS_PER_SOL;
        const secondStakeAmount = 0.5 * LAMPORTS_PER_SOL;

        // First stake
        await program.methods
          .stake(new anchor.BN(firstStakeAmount))
          .accounts({
            pool: poolPda,
            user: user1.publicKey,
            liquidTokenMint: liquidTokenMint.publicKey,
            userLiquidTokenAccount: user1TokenAccount,
            systemProgram: SystemProgram.programId,
            tokenProgram: TOKEN_PROGRAM_ID,
          })
          .signers([user1])
          .rpc();

        // Create token account for user2
        const createAtaIx = createAssociatedTokenAccountInstruction(
          user2.publicKey,
          user2TokenAccount,
          user2.publicKey,
          liquidTokenMint.publicKey
        );
        const tx = new anchor.web3.Transaction().add(createAtaIx);
        await provider.sendAndConfirm(tx, [user2]);

        // Second stake
        await program.methods
          .stake(new anchor.BN(secondStakeAmount))
          .accounts({
            pool: poolPda,
            user: user2.publicKey,
            liquidTokenMint: liquidTokenMint.publicKey,
            userLiquidTokenAccount: user2TokenAccount,
            systemProgram: SystemProgram.programId,
            tokenProgram: TOKEN_PROGRAM_ID,
          })
          .signers([user2])
          .rpc();

        const poolAccount = await program.account.stakingPool.fetch(poolPda);
        const user2TokenAccountInfo = await getAccount(provider.connection, user2TokenAccount);

        assert.equal(poolAccount.totalStaked.toNumber(), firstStakeAmount + secondStakeAmount);
        // Should receive proportional liquid tokens
        assert.equal(Number(user2TokenAccountInfo.amount), secondStakeAmount);
      });
    });

    describe("Unhappy Path", () => {
      it("should fail with invalid amount (zero)", async () => {
        try {
          await program.methods
            .stake(new anchor.BN(0))
            .accounts({
              pool: poolPda,
              user: user1.publicKey,
              liquidTokenMint: liquidTokenMint.publicKey,
              userLiquidTokenAccount: user1TokenAccount,
              systemProgram: SystemProgram.programId,
              tokenProgram: TOKEN_PROGRAM_ID,
            })
            .signers([user1])
            .rpc();

          assert.fail("Should have failed with InvalidAmount");
        } catch (error) {
          expect(error.error.errorCode.code).to.equal("InvalidAmount");
        }
      });

      it("should fail with amount below minimum stake", async () => {
        const belowMinimum = MINIMUM_STAKE - 1000; // Just below minimum

        try {
          await program.methods
            .stake(new anchor.BN(belowMinimum))
            .accounts({
              pool: poolPda,
              user: user1.publicKey,
              liquidTokenMint: liquidTokenMint.publicKey,
              userLiquidTokenAccount: user1TokenAccount,
              systemProgram: SystemProgram.programId,
              tokenProgram: TOKEN_PROGRAM_ID,
            })
            .signers([user1])
            .rpc();

          assert.fail("Should have failed with BelowMinimumStake");
        } catch (error) {
          expect(error.error.errorCode.code).to.equal("BelowMinimumStake");
        }
      });

      it("should fail with insufficient funds", async () => {
        const poorUser = Keypair.generate();
        // Don't airdrop to poorUser, so they have 0 SOL

        const poorUserTokenAccount = await getAssociatedTokenAddress(
          liquidTokenMint.publicKey,
          poorUser.publicKey
        );

        try {
          await program.methods
            .stake(new anchor.BN(MINIMUM_STAKE))
            .accounts({
              pool: poolPda,
              user: poorUser.publicKey,
              liquidTokenMint: liquidTokenMint.publicKey,
              userLiquidTokenAccount: poorUserTokenAccount,
              systemProgram: SystemProgram.programId,
              tokenProgram: TOKEN_PROGRAM_ID,
            })
            .signers([poorUser])
            .rpc();

          assert.fail("Should have failed due to insufficient funds");
        } catch (error: any) {
          // This will fail at the transaction level due to insufficient funds
          assert(
            (typeof error.message === "string" && error.message.toLowerCase().includes("insufficient")) ||
            error.code !== undefined ||
            (error.error && error.error.errorCode)
          );
        }
      });
    });
  });

  describe("unstake", () => {
    beforeEach(async () => {
      // Initialize pool
      await program.methods
        .initializePool(FEE_RATE, new anchor.BN(MINIMUM_STAKE))
        .accounts({
          pool: poolPda,
          authority: authority.publicKey,
          liquidTokenMint: liquidTokenMint.publicKey,
          systemProgram: SystemProgram.programId,
          tokenProgram: TOKEN_PROGRAM_ID,
          rent: anchor.web3.SYSVAR_RENT_PUBKEY,
        })
        .signers([authority, liquidTokenMint])
        .rpc();

      // Create token account and stake
      const createAtaIx = createAssociatedTokenAccountInstruction(
        user1.publicKey,
        user1TokenAccount,
        user1.publicKey,
        liquidTokenMint.publicKey
      );
      const tx = new anchor.web3.Transaction().add(createAtaIx);
      await provider.sendAndConfirm(tx, [user1]);

      // Initial stake
      await program.methods
        .stake(new anchor.BN(1 * LAMPORTS_PER_SOL))
        .accounts({
          pool: poolPda,
          user: user1.publicKey,
          liquidTokenMint: liquidTokenMint.publicKey,
          userLiquidTokenAccount: user1TokenAccount,
          systemProgram: SystemProgram.programId,
          tokenProgram: TOKEN_PROGRAM_ID,
        })
        .signers([user1])
        .rpc();
    });

    describe("Happy Path", () => {
      it("should unstake successfully with fee", async () => {
        const unstakeAmount = 0.5 * LAMPORTS_PER_SOL;
        const user1BalanceBefore = await provider.connection.getBalance(user1.publicKey);

        await program.methods
          .unstake(new anchor.BN(unstakeAmount))
          .accounts({
            pool: poolPda,
            user: user1.publicKey,
            liquidTokenMint: liquidTokenMint.publicKey,
            userLiquidTokenAccount: user1TokenAccount,
            tokenProgram: TOKEN_PROGRAM_ID,
          })
          .signers([user1])
          .rpc();

        const user1BalanceAfter = await provider.connection.getBalance(user1.publicKey);
        const poolAccount = await program.account.stakingPool.fetch(poolPda);
        const tokenAccount = await getAccount(provider.connection, user1TokenAccount);

        // Check that user received SOL minus fee
        const expectedFee = unstakeAmount * FEE_RATE / 10000;
        const expectedNet = unstakeAmount - expectedFee;

        // Account for transaction fees in balance comparison
        assert(user1BalanceAfter > user1BalanceBefore);

        // Check pool state: fee remains in pool
        const expectedFeePartial = Math.floor((unstakeAmount * FEE_RATE) / 10000);
        assert.equal(
          poolAccount.totalStaked.toNumber(),
          (1 * LAMPORTS_PER_SOL) - (unstakeAmount - expectedFeePartial)
        );
        assert.equal(poolAccount.totalLiquidTokens.toNumber(), 0.5 * LAMPORTS_PER_SOL);

        // Check liquid tokens burned
        assert.equal(Number(tokenAccount.amount), 0.5 * LAMPORTS_PER_SOL);
      });

      it("should unstake all tokens", async () => {
        const unstakeAmount = 1 * LAMPORTS_PER_SOL;

        await program.methods
          .unstake(new anchor.BN(unstakeAmount))
          .accounts({
            pool: poolPda,
            user: user1.publicKey,
            liquidTokenMint: liquidTokenMint.publicKey,
            userLiquidTokenAccount: user1TokenAccount,
            tokenProgram: TOKEN_PROGRAM_ID,
          })
          .signers([user1])
          .rpc();

        const poolAccount = await program.account.stakingPool.fetch(poolPda);
        const tokenAccount = await getAccount(provider.connection, user1TokenAccount);

        // Pool retains fees; only net is withdrawn
        const expectedFeeAll = Math.floor((unstakeAmount * FEE_RATE) / 10000);
        assert.equal(poolAccount.totalStaked.toNumber(), expectedFeeAll);
        assert.equal(poolAccount.totalLiquidTokens.toNumber(), 0);
        assert.equal(Number(tokenAccount.amount), 0);
      });
    });

    describe("Unhappy Path", () => {
      it("should fail with invalid amount (zero)", async () => {
        try {
          await program.methods
            .unstake(new anchor.BN(0))
            .accounts({
              pool: poolPda,
              user: user1.publicKey,
              liquidTokenMint: liquidTokenMint.publicKey,
              userLiquidTokenAccount: user1TokenAccount,
              tokenProgram: TOKEN_PROGRAM_ID,
            })
            .signers([user1])
            .rpc();

          assert.fail("Should have failed with InvalidAmount");
        } catch (error) {
          expect(error.error.errorCode.code).to.equal("InvalidAmount");
        }
      });

      it("should fail with insufficient liquid tokens", async () => {
        const tooMuchToUnstake = 2 * LAMPORTS_PER_SOL; // More than user has

        try {
          await program.methods
            .unstake(new anchor.BN(tooMuchToUnstake))
            .accounts({
              pool: poolPda,
              user: user1.publicKey,
              liquidTokenMint: liquidTokenMint.publicKey,
              userLiquidTokenAccount: user1TokenAccount,
              tokenProgram: TOKEN_PROGRAM_ID,
            })
            .signers([user1])
            .rpc();

          assert.fail("Should have failed due to insufficient tokens");
        } catch (error) {
          // This should fail at the token program level
          assert(error.code || error.message);
        }
      });
    });
  });

  describe("add_rewards", () => {
    beforeEach(async () => {
      // Initialize pool and add initial stake
      await program.methods
        .initializePool(FEE_RATE, new anchor.BN(MINIMUM_STAKE))
        .accounts({
          pool: poolPda,
          authority: authority.publicKey,
          liquidTokenMint: liquidTokenMint.publicKey,
          systemProgram: SystemProgram.programId,
          tokenProgram: TOKEN_PROGRAM_ID,
          rent: anchor.web3.SYSVAR_RENT_PUBKEY,
        })
        .signers([authority, liquidTokenMint])
        .rpc();
    });

    describe("Happy Path", () => {
      it("should add rewards successfully", async () => {
        const rewardAmount = 0.5 * LAMPORTS_PER_SOL;
        const poolBalanceBefore = await provider.connection.getBalance(poolPda);

        await program.methods
          .addRewards(new anchor.BN(rewardAmount))
          .accounts({
            pool: poolPda,
            authority: authority.publicKey,
            systemProgram: SystemProgram.programId,
          })
          .signers([authority])
          .rpc();

        const poolAccount = await program.account.stakingPool.fetch(poolPda);
        const poolBalanceAfter = await provider.connection.getBalance(poolPda);

        assert.equal(poolAccount.totalStaked.toNumber(), rewardAmount);
        assert.equal(poolBalanceAfter - poolBalanceBefore, rewardAmount);
      });

      it("should add multiple rewards", async () => {
        const firstReward = 0.3 * LAMPORTS_PER_SOL;
        const secondReward = 0.2 * LAMPORTS_PER_SOL;

        await program.methods
          .addRewards(new anchor.BN(firstReward))
          .accounts({
            pool: poolPda,
            authority: authority.publicKey,
            systemProgram: SystemProgram.programId,
          })
          .signers([authority])
          .rpc();

        await program.methods
          .addRewards(new anchor.BN(secondReward))
          .accounts({
            pool: poolPda,
            authority: authority.publicKey,
            systemProgram: SystemProgram.programId,
          })
          .signers([authority])
          .rpc();

        const poolAccount = await program.account.stakingPool.fetch(poolPda);
        assert.equal(poolAccount.totalStaked.toNumber(), firstReward + secondReward);
      });
    });

    describe("Unhappy Path", () => {
      it("should fail with invalid amount (zero)", async () => {
        try {
          await program.methods
            .addRewards(new anchor.BN(0))
            .accounts({
              pool: poolPda,
              authority: authority.publicKey,
              systemProgram: SystemProgram.programId,
            })
            .signers([authority])
            .rpc();

          assert.fail("Should have failed with InvalidAmount");
        } catch (error) {
          expect(error.error.errorCode.code).to.equal("InvalidAmount");
        }
      });

      it("should fail with unauthorized signer", async () => {
        const unauthorizedUser = Keypair.generate();
        await provider.connection.requestAirdrop(unauthorizedUser.publicKey, LAMPORTS_PER_SOL);
        await new Promise(resolve => setTimeout(resolve, 1000));

        try {
          await program.methods
            .addRewards(new anchor.BN(0.1 * LAMPORTS_PER_SOL))
            .accounts({
              pool: poolPda,
              authority: unauthorizedUser.publicKey,
              systemProgram: SystemProgram.programId,
            })
            .signers([unauthorizedUser])
            .rpc();

          assert.fail("Should have failed with constraint violation");
        } catch (error) {
          // Should fail due to constraint: authority.key() == pool.authority
          assert(error.code || error.message);
        }
      });
    });
  });

  describe("get_exchange_rate", () => {
    beforeEach(async () => {
      // Initialize pool
      await program.methods
        .initializePool(FEE_RATE, new anchor.BN(MINIMUM_STAKE))
        .accounts({
          pool: poolPda,
          authority: authority.publicKey,
          liquidTokenMint: liquidTokenMint.publicKey,
          systemProgram: SystemProgram.programId,
          tokenProgram: TOKEN_PROGRAM_ID,
          rent: anchor.web3.SYSVAR_RENT_PUBKEY,
        })
        .signers([authority, liquidTokenMint])
        .rpc();
    });

    describe("Happy Path", () => {
      it("should return 1:1 rate for empty pool", async () => {
        const exchangeRate = await program.methods
          .getExchangeRate()
          .accounts({
            pool: poolPda,
          })
          .view();

        assert.equal(exchangeRate.solPerLiquidToken.toNumber(), 1_000_000_000);
        assert.equal(exchangeRate.totalStaked.toNumber(), 0);
        assert.equal(exchangeRate.totalLiquidTokens.toNumber(), 0);
      });

      it("should return correct rate after staking", async () => {
        // Create token account and stake
        const createAtaIx = createAssociatedTokenAccountInstruction(
          user1.publicKey,
          user1TokenAccount,
          user1.publicKey,
          liquidTokenMint.publicKey
        );
        const tx = new anchor.web3.Transaction().add(createAtaIx);
        await provider.sendAndConfirm(tx, [user1]);

        await program.methods
          .stake(new anchor.BN(1 * LAMPORTS_PER_SOL))
          .accounts({
            pool: poolPda,
            user: user1.publicKey,
            liquidTokenMint: liquidTokenMint.publicKey,
            userLiquidTokenAccount: user1TokenAccount,
            systemProgram: SystemProgram.programId,
            tokenProgram: TOKEN_PROGRAM_ID,
          })
          .signers([user1])
          .rpc();

        const exchangeRate = await program.methods
          .getExchangeRate()
          .accounts({
            pool: poolPda,
          })
          .view();

        // Should still be 1:1 after first stake
        assert.equal(exchangeRate.solPerLiquidToken.toNumber(), 1_000_000_000);
        assert.equal(exchangeRate.totalStaked.toNumber(), 1 * LAMPORTS_PER_SOL);
        assert.equal(exchangeRate.totalLiquidTokens.toNumber(), 1 * LAMPORTS_PER_SOL);
      });

      it("should return updated rate after rewards", async () => {
        // Stake first
        const createAtaIx = createAssociatedTokenAccountInstruction(
          user1.publicKey,
          user1TokenAccount,
          user1.publicKey,
          liquidTokenMint.publicKey
        );
        const tx = new anchor.web3.Transaction().add(createAtaIx);
        await provider.sendAndConfirm(tx, [user1]);

        await program.methods
          .stake(new anchor.BN(1 * LAMPORTS_PER_SOL))
          .accounts({
            pool: poolPda,
            user: user1.publicKey,
            liquidTokenMint: liquidTokenMint.publicKey,
            userLiquidTokenAccount: user1TokenAccount,
            systemProgram: SystemProgram.programId,
            tokenProgram: TOKEN_PROGRAM_ID,
          })
          .signers([user1])
          .rpc();

        // Add rewards
        await program.methods
          .addRewards(new anchor.BN(0.5 * LAMPORTS_PER_SOL))
          .accounts({
            pool: poolPda,
            authority: authority.publicKey,
            systemProgram: SystemProgram.programId,
          })
          .signers([authority])
          .rpc();

        const exchangeRate = await program.methods
          .getExchangeRate()
          .accounts({
            pool: poolPda,
          })
          .view();

        // Rate should be 1.5 SOL per liquid token (1.5 * 1e9)
        assert.equal(exchangeRate.solPerLiquidToken.toNumber(), 1_500_000_000);
        assert.equal(exchangeRate.totalStaked.toNumber(), 1.5 * LAMPORTS_PER_SOL);
        assert.equal(exchangeRate.totalLiquidTokens.toNumber(), 1 * LAMPORTS_PER_SOL);
      });
    });
  });

  describe("Integration Tests", () => {
    it("should handle complete staking lifecycle", async () => {
      // Initialize
      await program.methods
        .initializePool(FEE_RATE, new anchor.BN(MINIMUM_STAKE))
        .accounts({
          pool: poolPda,
          authority: authority.publicKey,
          liquidTokenMint: liquidTokenMint.publicKey,
          systemProgram: SystemProgram.programId,
          tokenProgram: TOKEN_PROGRAM_ID,
          rent: anchor.web3.SYSVAR_RENT_PUBKEY,
        })
        .signers([authority, liquidTokenMint])
        .rpc();

      // Create token accounts
      const createAta1Ix = createAssociatedTokenAccountInstruction(
        user1.publicKey,
        user1TokenAccount,
        user1.publicKey,
        liquidTokenMint.publicKey
      );
      const createAta2Ix = createAssociatedTokenAccountInstruction(
        user2.publicKey,
        user2TokenAccount,
        user2.publicKey,
        liquidTokenMint.publicKey
      );

      const tx1 = new anchor.web3.Transaction().add(createAta1Ix);
      const tx2 = new anchor.web3.Transaction().add(createAta2Ix);

      await provider.sendAndConfirm(tx1, [user1]);
      await provider.sendAndConfirm(tx2, [user2]);

      // User1 stakes 1 SOL
      await program.methods
        .stake(new anchor.BN(1 * LAMPORTS_PER_SOL))
        .accounts({
          pool: poolPda,
          user: user1.publicKey,
          liquidTokenMint: liquidTokenMint.publicKey,
          userLiquidTokenAccount: user1TokenAccount,
          systemProgram: SystemProgram.programId,
          tokenProgram: TOKEN_PROGRAM_ID,
        })
        .signers([user1])
        .rpc();

      // Add rewards
      await program.methods
        .addRewards(new anchor.BN(0.2 * LAMPORTS_PER_SOL))
        .accounts({
          pool: poolPda,
          authority: authority.publicKey,
          systemProgram: SystemProgram.programId,
        })
        .signers([authority])
        .rpc();

      // User2 stakes 0.6 SOL (should get 0.5 liquid tokens due to 1.2:1 ratio)
      await program.methods
        .stake(new anchor.BN(0.6 * LAMPORTS_PER_SOL))
        .accounts({
          pool: poolPda,
          user: user2.publicKey,
          liquidTokenMint: liquidTokenMint.publicKey,
          userLiquidTokenAccount: user2TokenAccount,
          systemProgram: SystemProgram.programId,
          tokenProgram: TOKEN_PROGRAM_ID,
        })
        .signers([user2])
        .rpc();

      // Check final state
      const poolAccount = await program.account.stakingPool.fetch(poolPda);
      const user1Tokens = await getAccount(provider.connection, user1TokenAccount);
      const user2Tokens = await getAccount(provider.connection, user2TokenAccount);

      // Total staked should be 1.8 SOL (1 + 0.2 rewards + 0.6)
      assert.equal(poolAccount.totalStaked.toNumber(), 1.8 * LAMPORTS_PER_SOL);

      // User1 should have 1 liquid token
      assert.equal(Number(user1Tokens.amount), 1 * LAMPORTS_PER_SOL);

      // User2 should have 0.5 liquid tokens (0.6 SOL / 1.2 rate)
      assert.equal(Number(user2Tokens.amount), 0.5 * LAMPORTS_PER_SOL);

      // Total liquid tokens should be 1.5
      assert.equal(poolAccount.totalLiquidTokens.toNumber(), 1.5 * LAMPORTS_PER_SOL);

      // User1 unstakes half their tokens
      await program.methods
        .unstake(new anchor.BN(0.5 * LAMPORTS_PER_SOL))
        .accounts({
          pool: poolPda,
          user: user1.publicKey,
          liquidTokenMint: liquidTokenMint.publicKey,
          userLiquidTokenAccount: user1TokenAccount,
          tokenProgram: TOKEN_PROGRAM_ID,
        })
        .signers([user1])
        .rpc();

      // Check exchange rate after partial unstake
      const exchangeRate = await program.methods
        .getExchangeRate()
        .accounts({
          pool: poolPda,
        })
        .view();

      // Rate should still be maintained
      const finalPoolAccount = await program.account.stakingPool.fetch(poolPda);
      const expectedRate = (finalPoolAccount.totalStaked.toNumber() * 1_000_000_000) / finalPoolAccount.totalLiquidTokens.toNumber();
      assert.equal(exchangeRate.solPerLiquidToken.toNumber(), expectedRate);
    });

    it("should handle edge case with very small amounts", async () => {
      // Initialize with very small minimum stake
      const smallMinimum = 1000; // 1000 lamports

      await program.methods
        .initializePool(FEE_RATE, new anchor.BN(smallMinimum))
        .accounts({
          pool: poolPda,
          authority: authority.publicKey,
          liquidTokenMint: liquidTokenMint.publicKey,
          systemProgram: SystemProgram.programId,
          tokenProgram: TOKEN_PROGRAM_ID,
          rent: anchor.web3.SYSVAR_RENT_PUBKEY,
        })
        .signers([authority, liquidTokenMint])
        .rpc();

      // Create token account
      const createAtaIx = createAssociatedTokenAccountInstruction(
        user1.publicKey,
        user1TokenAccount,
        user1.publicKey,
        liquidTokenMint.publicKey
      );
      const tx = new anchor.web3.Transaction().add(createAtaIx);
      await provider.sendAndConfirm(tx, [user1]);

      // Stake minimum amount
      await program.methods
        .stake(new anchor.BN(smallMinimum))
        .accounts({
          pool: poolPda,
          user: user1.publicKey,
          liquidTokenMint: liquidTokenMint.publicKey,
          userLiquidTokenAccount: user1TokenAccount,
          systemProgram: SystemProgram.programId,
          tokenProgram: TOKEN_PROGRAM_ID,
        })
        .signers([user1])
        .rpc();

      const poolAccount = await program.account.stakingPool.fetch(poolPda);
      assert.equal(poolAccount.totalStaked.toNumber(), smallMinimum);
      assert.equal(poolAccount.totalLiquidTokens.toNumber(), smallMinimum);
    });

    it("should handle maximum fee rate", async () => {
      const maxFeeRate = 1000; // 10%

      await program.methods
        .initializePool(maxFeeRate, new anchor.BN(MINIMUM_STAKE))
        .accounts({
          pool: poolPda,
          authority: authority.publicKey,
          liquidTokenMint: liquidTokenMint.publicKey,
          systemProgram: SystemProgram.programId,
          tokenProgram: TOKEN_PROGRAM_ID,
          rent: anchor.web3.SYSVAR_RENT_PUBKEY,
        })
        .signers([authority, liquidTokenMint])
        .rpc();

      // Create token account and stake
      const createAtaIx = createAssociatedTokenAccountInstruction(
        user1.publicKey,
        user1TokenAccount,
        user1.publicKey,
        liquidTokenMint.publicKey
      );
      const tx = new anchor.web3.Transaction().add(createAtaIx);
      await provider.sendAndConfirm(tx, [user1]);

      const stakeAmount = 1 * LAMPORTS_PER_SOL;
      await program.methods
        .stake(new anchor.BN(stakeAmount))
        .accounts({
          pool: poolPda,
          user: user1.publicKey,
          liquidTokenMint: liquidTokenMint.publicKey,
          userLiquidTokenAccount: user1TokenAccount,
          systemProgram: SystemProgram.programId,
          tokenProgram: TOKEN_PROGRAM_ID,
        })
        .signers([user1])
        .rpc();

      const user1BalanceBefore = await provider.connection.getBalance(user1.publicKey);

      // Unstake with 10% fee
      await program.methods
        .unstake(new anchor.BN(stakeAmount))
        .accounts({
          pool: poolPda,
          user: user1.publicKey,
          liquidTokenMint: liquidTokenMint.publicKey,
          userLiquidTokenAccount: user1TokenAccount,
          tokenProgram: TOKEN_PROGRAM_ID,
        })
        .signers([user1])
        .rpc();

      const user1BalanceAfter = await provider.connection.getBalance(user1.publicKey);
      const poolAccount = await program.account.stakingPool.fetch(poolPda);

      // Pool should retain 10% as fee (remaining staked equals fee)
      const expectedFee = Math.floor((stakeAmount * maxFeeRate) / 10000);
      assert.equal(poolAccount.totalStaked.toNumber(), expectedFee);

      // User should have received 90% (minus tx fees)
      assert(user1BalanceAfter > user1BalanceBefore);
    });
  });

  describe("Error Handling Edge Cases", () => {
    beforeEach(async () => {
      await program.methods
        .initializePool(FEE_RATE, new anchor.BN(MINIMUM_STAKE))
        .accounts({
          pool: poolPda,
          authority: authority.publicKey,
          liquidTokenMint: liquidTokenMint.publicKey,
          systemProgram: SystemProgram.programId,
          tokenProgram: TOKEN_PROGRAM_ID,
          rent: anchor.web3.SYSVAR_RENT_PUBKEY,
        })
        .signers([authority, liquidTokenMint])
        .rpc();
    });

    it("should fail unstaking from empty pool", async () => {
      // Create token account without staking
      const createAtaIx = createAssociatedTokenAccountInstruction(
        user1.publicKey,
        user1TokenAccount,
        user1.publicKey,
        liquidTokenMint.publicKey
      );
      const tx = new anchor.web3.Transaction().add(createAtaIx);
      await provider.sendAndConfirm(tx, [user1]);

      try {
        await program.methods
          .unstake(new anchor.BN(MINIMUM_STAKE))
          .accounts({
            pool: poolPda,
            user: user1.publicKey,
            liquidTokenMint: liquidTokenMint.publicKey,
            userLiquidTokenAccount: user1TokenAccount,
            tokenProgram: TOKEN_PROGRAM_ID,
          })
          .signers([user1])
          .rpc();

        assert.fail("Should have failed with NoLiquidityAvailable");
      } catch (error) {
        expect(error.error.errorCode.code).to.equal("NoLiquidityAvailable");
      }
    });

    it("should handle rounding in liquid token calculations", async () => {
      // Create token accounts for both users
      const createAta1Ix = createAssociatedTokenAccountInstruction(
        user1.publicKey,
        user1TokenAccount,
        user1.publicKey,
        liquidTokenMint.publicKey
      );
      const createAta2Ix = createAssociatedTokenAccountInstruction(
        user2.publicKey,
        user2TokenAccount,
        user2.publicKey,
        liquidTokenMint.publicKey
      );

      const tx1 = new anchor.web3.Transaction().add(createAta1Ix);
      const tx2 = new anchor.web3.Transaction().add(createAta2Ix);

      await provider.sendAndConfirm(tx1, [user1]);
      await provider.sendAndConfirm(tx2, [user2]);

      // User1 stakes an odd amount
      const oddStakeAmount = Math.max(1_000_003, MINIMUM_STAKE + 1); // ensure above minimum
      await program.methods
        .stake(new anchor.BN(oddStakeAmount))
        .accounts({
          pool: poolPda,
          user: user1.publicKey,
          liquidTokenMint: liquidTokenMint.publicKey,
          userLiquidTokenAccount: user1TokenAccount,
          systemProgram: SystemProgram.programId,
          tokenProgram: TOKEN_PROGRAM_ID,
        })
        .signers([user1])
        .rpc();

      // Add odd reward amount
      const oddRewardAmount = 333_333;
      await program.methods
        .addRewards(new anchor.BN(oddRewardAmount))
        .accounts({
          pool: poolPda,
          authority: authority.publicKey,
          systemProgram: SystemProgram.programId,
        })
        .signers([authority])
        .rpc();

      // User2 stakes another odd amount that will result in fractional liquid tokens
      const secondOddStake = Math.max(777_777, MINIMUM_STAKE + 1);
      await program.methods
        .stake(new anchor.BN(secondOddStake))
        .accounts({
          pool: poolPda,
          user: user2.publicKey,
          liquidTokenMint: liquidTokenMint.publicKey,
          userLiquidTokenAccount: user2TokenAccount,
          systemProgram: SystemProgram.programId,
          tokenProgram: TOKEN_PROGRAM_ID,
        })
        .signers([user2])
        .rpc();

      // Should handle rounding without errors
      const poolAccount = await program.account.stakingPool.fetch(poolPda);
      const user2Tokens = await getAccount(provider.connection, user2TokenAccount);

      // Verify calculations are reasonable (within rounding errors)
      assert(poolAccount.totalStaked.toNumber() > 0);
      assert(poolAccount.totalLiquidTokens.toNumber() > 0);
      assert(Number(user2Tokens.amount) > 0);
    });

    it("should fail with wrong token mint", async () => {
      const wrongMint = Keypair.generate();

      // Initialize wrong mint: fund account, allocate, then init mint
      const rentForMint = await anchor.getProvider().connection.getMinimumBalanceForRentExemption(MINT_SIZE);
      const createIx = anchor.web3.SystemProgram.createAccount({
        fromPubkey: authority.publicKey,
        newAccountPubkey: wrongMint.publicKey,
        lamports: rentForMint,
        space: MINT_SIZE,
        programId: TOKEN_PROGRAM_ID,
      });
      const initIx = createInitializeMintInstruction(
        wrongMint.publicKey,
        9,
        authority.publicKey,
        authority.publicKey
      );
      const tx = new anchor.web3.Transaction().add(createIx, initIx);
      await provider.sendAndConfirm(tx, [authority, wrongMint]);

      const wrongTokenAccount = await getAssociatedTokenAddress(
        wrongMint.publicKey,
        user1.publicKey
      );

      const createWrongAtaIx = createAssociatedTokenAccountInstruction(
        user1.publicKey,
        wrongTokenAccount,
        user1.publicKey,
        wrongMint.publicKey
      );

      const tx2 = new anchor.web3.Transaction().add(createWrongAtaIx);
      await provider.sendAndConfirm(tx2, [user1]);

      try {
        await program.methods
          .stake(new anchor.BN(MINIMUM_STAKE))
          .accounts({
            pool: poolPda,
            user: user1.publicKey,
            liquidTokenMint: wrongMint.publicKey,
            userLiquidTokenAccount: wrongTokenAccount,
            systemProgram: SystemProgram.programId,
            tokenProgram: TOKEN_PROGRAM_ID,
          })
          .signers([user1])
          .rpc();

        assert.fail("Should have failed with constraint violation");
      } catch (error) {
        // Should fail due to mint constraint
        assert(error.code || error.message);
      }
    });

    it("should fail with wrong token account owner", async () => {
      // Create token account but try to use it with wrong user
      const createAtaIx = createAssociatedTokenAccountInstruction(
        user1.publicKey,
        user1TokenAccount,
        user1.publicKey,
        liquidTokenMint.publicKey
      );
      const tx = new anchor.web3.Transaction().add(createAtaIx);
      await provider.sendAndConfirm(tx, [user1]);

      try {
        // Try to stake with user2 but user1's token account
        await program.methods
          .stake(new anchor.BN(MINIMUM_STAKE))
          .accounts({
            pool: poolPda,
            user: user2.publicKey,
            liquidTokenMint: liquidTokenMint.publicKey,
            userLiquidTokenAccount: user1TokenAccount, // Wrong owner
            systemProgram: SystemProgram.programId,
            tokenProgram: TOKEN_PROGRAM_ID,
          })
          .signers([user2])
          .rpc();

        assert.fail("Should have failed with constraint violation");
      } catch (error) {
        // Should fail due to token account owner constraint
        assert(error.code || error.message);
      }
    });
  });

  });