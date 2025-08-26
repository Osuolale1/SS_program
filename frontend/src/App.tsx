import React, { useState, useEffect } from 'react';
import { Wallet, TrendingUp, Coins, DollarSign, Info, AlertCircle, CheckCircle, ExternalLink, Percent } from 'lucide-react';

// Interfaces for TypeScript
interface PoolStats {
  totalStaked: number;
  totalLiquidTokens: number;
  feeRate: number;
  minimumStake: number;
  exchangeRate: number;
  interestRate: number;
  maxLtv: number;
}

interface UserVault {
  borrowedAmount: number;
  collateralAmount: number;
  shortPosition: number;
}

interface Notification {
  type: 'success' | 'error' | 'info' | '';
  message: string;
}

// Program constants
const PROGRAM_ID = 'CTz1xvxZ4w2x1HkcrjwFRD3TvgqWeyQ4Ln8DYAMStFUp';

// Mock data
const mockPoolData: PoolStats = {
  totalStaked: 15420.5,
  totalLiquidTokens: 14850.2,
  feeRate: 5,
  minimumStake: 0.1,
  exchangeRate: 1.0384,
  interestRate: 3,
  maxLtv: 50,
};

const mockUserVault: UserVault = {
  borrowedAmount: 0,
  collateralAmount: 0,
  shortPosition: 0,
};

const LiquidStakingApp: React.FC = () => {
  const [connected, setConnected] = useState<boolean>(false);
  const [userBalance, setUserBalance] = useState<number>(125);
  const [userLiquidTokens, setUserLiquidTokens] = useState<number>(3.2567);
  const [userVault, setUserVault] = useState<UserVault>(mockUserVault);
  const [stakeAmount, setStakeAmount] = useState<string>('');
  const [unstakeAmount, setUnstakeAmount] = useState<string>('');
  const [borrowAmount, setBorrowAmount] = useState<string>('');
  const [repayAmount, setRepayAmount] = useState<string>('');
  const [leverageAmount, setLeverageAmount] = useState<string>('');
  const [shortAmount, setShortAmount] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(false);
  const [notification, setNotification] = useState<Notification>({ type: '', message: '' });
  const [poolStats, setPoolStats] = useState<PoolStats>(mockPoolData);
  const [activeTab, setActiveTab] = useState<string>('stake');
  const [liquidTokenMint, setLiquidTokenMint] = useState<string>('Loading...');

  // Mock function to simulate fetching liquid token mint
  useEffect(() => {
    // In a real implementation, this would fetch from the pool account
    setTimeout(() => {
      setLiquidTokenMint('Pool not initialized yet');
    }, 1000);
  }, []);

  const showNotification = (type: Notification['type'], message: string) => {
    setNotification({ type, message });
    setTimeout(() => setNotification({ type: '', message: '' }), 5000);
  };

  const connectWallet = () => {
    setLoading(true);
    setTimeout(() => {
      setConnected(true);
      setLoading(false);
      showNotification('success', 'Wallet connected successfully!');
    }, 1500);
  };

  const disconnectWallet = () => {
    setConnected(false);
    setUserBalance(0);
    setUserLiquidTokens(0);
    setUserVault(mockUserVault);
    showNotification('info', 'Wallet disconnected');
  };

  const handleStake = async () => {
    if (!stakeAmount || parseFloat(stakeAmount) <= 0) return;
    setLoading(true);
    setTimeout(() => {
      const amount = parseFloat(stakeAmount);
      const liquidTokensToReceive = amount / poolStats.exchangeRate;
      setUserBalance(prev => prev - amount);
      setUserLiquidTokens(prev => prev + liquidTokensToReceive);
      setPoolStats(prev => ({
        ...prev,
        totalStaked: prev.totalStaked + amount,
        totalLiquidTokens: prev.totalLiquidTokens + liquidTokensToReceive,
      }));
      showNotification('success', `Staked ${amount} SOL for ${liquidTokensToReceive.toFixed(6)} liquid tokens!`);
      setStakeAmount('');
      setLoading(false);
    }, 2000);
  };

  const handleUnstake = async () => {
    if (!unstakeAmount || parseFloat(unstakeAmount) <= 0) return;
    setLoading(true);
    setTimeout(() => {
      const liquidAmount = parseFloat(unstakeAmount);
      const solToReceive = liquidAmount * poolStats.exchangeRate;
      const fee = solToReceive * (poolStats.feeRate / 100);
      const netReceive = solToReceive - fee;
      setUserLiquidTokens(prev => prev - liquidAmount);
      setUserBalance(prev => prev + netReceive);
      setPoolStats(prev => ({
        ...prev,
        totalStaked: prev.totalStaked - solToReceive,
        totalLiquidTokens: prev.totalLiquidTokens - liquidAmount,
      }));
      showNotification('success', `Unstaked ${unstakeAmount} liquid tokens for ${netReceive.toFixed(6)} SOL (fee: ${fee.toFixed(6)} SOL)!`);
      setUnstakeAmount('');
      setLoading(false);
    }, 2000);
  };

  const handleClaimRewards = async () => {
    setLoading(true);
    setTimeout(() => {
      const rewards = userLiquidTokens * (poolStats.interestRate / 100) * 0.01; // Simplified mock
      setUserBalance(prev => prev + rewards);
      showNotification('success', `Claimed ${rewards.toFixed(6)} SOL in rewards!`);
      setLoading(false);
    }, 2000);
  };

  const handleBorrow = async () => {
    if (!borrowAmount || parseFloat(borrowAmount) <= 0) return;
    setLoading(true);
    setTimeout(() => {
      const amount = parseFloat(borrowAmount);
      const maxBorrow = (userLiquidTokens * poolStats.exchangeRate * poolStats.maxLtv) / 100;
      if (amount > maxBorrow) {
        showNotification('error', 'Borrow amount exceeds max LTV ratio!');
        setLoading(false);
        return;
      }
      setUserBalance(prev => prev + amount);
      setUserVault(prev => ({
        ...prev,
        borrowedAmount: prev.borrowedAmount + amount,
        collateralAmount: userLiquidTokens,
      }));
      setPoolStats(prev => ({
        ...prev,
        totalStaked: prev.totalStaked - amount,
      }));
      showNotification('success', `Borrowed ${amount} SOL against ${userLiquidTokens.toFixed(6)} liquid tokens!`);
      setBorrowAmount('');
      setLoading(false);
    }, 2000);
  };

  const handleRepay = async () => {
    if (!repayAmount || parseFloat(repayAmount) <= 0) return;
    setLoading(true);
    setTimeout(() => {
      const amount = parseFloat(repayAmount);
      if (amount > userVault.borrowedAmount) {
        showNotification('error', 'Repay amount exceeds borrowed amount!');
        setLoading(false);
        return;
      }
      setUserBalance(prev => prev - amount);
      setUserVault(prev => ({
        ...prev,
        borrowedAmount: prev.borrowedAmount - amount,
      }));
      setPoolStats(prev => ({
        ...prev,
        totalStaked: prev.totalStaked + amount,
      }));
      showNotification('success', `Repaid ${amount} SOL!`);
      setRepayAmount('');
      setLoading(false);
    }, 2000);
  };

  const handleLeverageLong = async () => {
    if (!leverageAmount || parseFloat(leverageAmount) <= 0) return;
    setLoading(true);
    setTimeout(() => {
      const amount = parseFloat(leverageAmount);
      const maxBorrow = (userLiquidTokens * poolStats.exchangeRate * poolStats.maxLtv) / 100;
      if (amount > maxBorrow) {
        showNotification('error', 'Leverage amount exceeds max LTV ratio!');
        setLoading(false);
        return;
      }
      const liquidTokensToReceive = amount / poolStats.exchangeRate;
      setUserLiquidTokens(prev => prev + liquidTokensToReceive);
      setUserVault(prev => ({
        ...prev,
        borrowedAmount: prev.borrowedAmount + amount,
        collateralAmount: userLiquidTokens + liquidTokensToReceive,
      }));
      setPoolStats(prev => ({
        ...prev,
        totalStaked: prev.totalStaked + amount,
        totalLiquidTokens: prev.totalLiquidTokens + liquidTokensToReceive,
      }));
      showNotification('success', `Leveraged ${amount} SOL for ${liquidTokensToReceive.toFixed(6)} liquid tokens!`);
      setLeverageAmount('');
      setLoading(false);
    }, 2000);
  };

  const handleShort = async () => {
    if (!shortAmount || parseFloat(shortAmount) <= 0) return;
    setLoading(true);
    setTimeout(() => {
      const liquidAmount = parseFloat(shortAmount);
      const solToReceive = liquidAmount * poolStats.exchangeRate;
      const maxBorrow = (userLiquidTokens * poolStats.exchangeRate * poolStats.maxLtv) / 100;
      if (solToReceive > maxBorrow) {
        showNotification('error', 'Short amount exceeds max LTV ratio!');
        setLoading(false);
        return;
      }
      setUserBalance(prev => prev + solToReceive);
      setUserLiquidTokens(prev => prev + liquidAmount);
      setUserVault(prev => ({
        ...prev,
        borrowedAmount: prev.borrowedAmount + solToReceive,
        collateralAmount: userLiquidTokens,
        shortPosition: prev.shortPosition + liquidAmount,
      }));
      setPoolStats(prev => ({
        ...prev,
        totalStaked: prev.totalStaked - solToReceive,
        totalLiquidTokens: prev.totalLiquidTokens + liquidAmount,
      }));
      showNotification('success', `Shorted ${liquidAmount} liquid tokens for ${solToReceive.toFixed(6)} SOL!`);
      setShortAmount('');
      setLoading(false);
    }, 2000);
  };

  useEffect(() => {
    if (!connected) return;
    const interval = setInterval(() => {
      setPoolStats(prev => {
        const rewards = Math.random() * 0.5 + 0.1;
        const newTotalStaked = prev.totalStaked + rewards;
        return {
          ...prev,
          totalStaked: newTotalStaked,
          exchangeRate: prev.totalLiquidTokens ? newTotalStaked / prev.totalLiquidTokens : 1,
        };
      });
    }, 10000);
    return () => clearInterval(interval);
  }, [connected]);

  if (!connected) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-purple-900 via-blue-900 to-indigo-900 flex items-center justify-center">
        <div className="text-center p-8 bg-white/10 backdrop-blur-lg rounded-2xl border border-white/20">
          <Wallet className="mx-auto mb-4 h-16 w-16 text-purple-300" />
          <h1 className="text-3xl font-bold text-white mb-4">Liquid Staking Protocol</h1>
          <p className="text-purple-200 mb-6 max-w-md">
            Stake your SOL, borrow against your stake, leverage your position, or short liquid tokens while earning rewards.
          </p>
          <button
            onClick={connectWallet}
            disabled={loading}
            className="bg-purple-600 hover:bg-purple-700 disabled:bg-purple-800 text-white font-bold py-3 px-8 rounded-lg transition-colors duration-200 flex items-center space-x-2 mx-auto"
          >
            {loading ? (
              <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-white"></div>
            ) : (
              <Wallet className="h-5 w-5" />
            )}
            <span>{loading ? 'Connecting...' : 'Connect Wallet'}</span>
          </button>
          <div className="mt-8 p-4 bg-blue-500/20 rounded-lg border border-blue-500/30">
            <div className="flex items-center justify-center space-x-2 mb-2">
              <Info className="h-4 w-4 text-blue-400" />
              <span className="text-blue-200 text-sm font-medium">Demo Mode</span>
            </div>
            <p className="text-blue-100 text-xs">
              This is a demo interface. In production, connect with Phantom, Solflare, or other Solana wallets.
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-purple-900 via-blue-900 to-indigo-900 text-white">
      <div className="border-b border-white/10 backdrop-blur-lg bg-white/5">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4">
          <div className="flex justify-between items-center">
            <div className="flex items-center space-x-2">
              <TrendingUp className="h-8 w-8 text-purple-400" />
              <h1 className="text-2xl font-bold">Liquid Staking Protocol</h1>
            </div>
            <div className="flex items-center space-x-4">
              <div className="text-sm">
                <div className="text-gray-300">SOL Balance: {userBalance.toFixed(4)}</div>
                <div className="text-purple-300">Liquid Tokens: {userLiquidTokens.toFixed(6)}</div>
                <div className="text-yellow-300">Borrowed: {userVault.borrowedAmount.toFixed(4)} SOL</div>
              </div>
              <button
                onClick={disconnectWallet}
                className="bg-red-600 hover:bg-red-700 text-white text-sm py-2 px-4 rounded-lg transition-colors"
              >
                Disconnect
              </button>
            </div>
          </div>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        {notification.message && (
          <div
            className={`mb-6 p-4 rounded-lg flex items-center space-x-2 ${
              notification.type === 'success'
                ? 'bg-green-500/20 border border-green-500/30'
                : notification.type === 'error'
                ? 'bg-red-500/20 border border-red-500/30'
                : 'bg-blue-500/20 border border-blue-500/30'
            }`}
          >
            {notification.type === 'success' ? (
              <CheckCircle className="h-5 w-5 text-green-400" />
            ) : notification.type === 'error' ? (
              <AlertCircle className="h-5 w-5 text-red-400" />
            ) : (
              <Info className="h-5 w-5 text-blue-400" />
            )}
            <span>{notification.message}</span>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-4 gap-6 mb-8">
          <div className="bg-white/10 backdrop-blur-lg rounded-2xl p-6 border border-white/20">
            <div className="flex items-center space-x-2 mb-2">
              <DollarSign className="h-6 w-6 text-green-400" />
              <h3 className="text-lg font-semibold">Total Staked</h3>
            </div>
            <p className="text-3xl font-bold text-green-400">
              {poolStats.totalStaked.toLocaleString(undefined, { maximumFractionDigits: 2 })} SOL
            </p>
            <p className="text-sm text-gray-400 mt-1">
              ${(poolStats.totalStaked * 85).toLocaleString(undefined, { maximumFractionDigits: 0 })} USD
            </p>
          </div>
          <div className="bg-white/10 backdrop-blur-lg rounded-2xl p-6 border border-white/20">
            <div className="flex items-center space-x-2 mb-2">
              <Coins className="h-6 w-6 text-purple-400" />
              <h3 className="text-lg font-semibold">Exchange Rate</h3>
            </div>
            <p className="text-3xl font-bold text-purple-400">{poolStats.exchangeRate.toFixed(4)}</p>
            <p className="text-sm text-gray-400">SOL per Liquid Token</p>
          </div>
          <div className="bg-white/10 backdrop-blur-lg rounded-2xl p-6 border border-white/20">
            <div className="flex items-center space-x-2 mb-2">
              <Percent className="h-6 w-6 text-blue-400" />
              <h3 className="text-lg font-semibold">Interest Rate</h3>
            </div>
            <p className="text-3xl font-bold text-blue-400">{poolStats.interestRate}%</p>
            <p className="text-sm text-gray-400">Annual</p>
          </div>
          <div className="bg-white/10 backdrop-blur-lg rounded-2xl p-6 border border-white/20">
            <div className="flex items-center space-x-2 mb-2">
              <AlertCircle className="h-6 w-6 text-yellow-400" />
              <h3 className="text-lg font-semibold">Max LTV</h3>
            </div>
            <p className="text-3xl font-bold text-yellow-400">{poolStats.maxLtv}%</p>
            <p className="text-sm text-gray-400">Loan-to-Value</p>
          </div>
        </div>

        <div className="bg-white/10 backdrop-blur-lg rounded-2xl p-6 border border-white/20 mb-8">
          <div className="flex space-x-4 mb-6 border-b border-white/20">
            {(['stake', 'unstake', 'claim', 'borrow', 'repay', 'leverage', 'short'] as const).map(tab => (
              <button
                key={tab}
                onClick={() => setActiveTab(tab)}
                className={`pb-2 px-4 text-sm font-semibold capitalize ${
                  activeTab === tab ? 'border-b-2 border-purple-400 text-purple-400' : 'text-gray-300'
                }`}
              >
                {tab.replace('leverage', 'leverage long')}
              </button>
            ))}
          </div>

          {activeTab === 'stake' && (
            <div className="space-y-4">
              <h2 className="text-2xl font-bold mb-6 flex items-center space-x-2">
                <TrendingUp className="h-6 w-6 text-green-400" />
                <span>Stake SOL</span>
              </h2>
              <div>
                <label className="block text-sm font-medium mb-2">Amount (SOL)</label>
                <input
                  type="number"
                  value={stakeAmount}
                  onChange={e => setStakeAmount(e.target.value)}
                  className="w-full px-4 py-3 bg-white/10 border border-white/20 rounded-lg focus:outline-none focus:border-purple-400 text-white placeholder-gray-400"
                  placeholder="0.00"
                  step="0.01"
                />
                <div className="flex justify-between text-sm text-gray-400 mt-1">
                  <span>Min: {poolStats.minimumStake} SOL</span>
                  <span>Available: {userBalance.toFixed(4)} SOL</span>
                </div>
              </div>
              <div className="flex space-x-2">
                {[0.25, 0.5, 0.75, 1].map(perc => (
                  <button
                    key={perc}
                    onClick={() => setStakeAmount((userBalance * perc).toFixed(4))}
                    className="flex-1 py-2 px-3 bg-white/10 hover:bg-white/20 rounded-lg text-sm transition-colors"
                  >
                    {perc === 1 ? 'Max' : `${perc * 100}%`}
                  </button>
                ))}
              </div>
              {stakeAmount && (
                <div className="bg-white/5 rounded-lg p-3">
                  <div className="text-sm text-gray-400">You will receive approximately:</div>
                  <div className="text-lg font-semibold text-purple-400">
                    {(parseFloat(stakeAmount) / poolStats.exchangeRate).toFixed(6)} Liquid Tokens
                  </div>
                </div>
              )}
              <button
                onClick={handleStake}
                disabled={
                  !stakeAmount ||
                  loading ||
                  parseFloat(stakeAmount) <= 0 ||
                  parseFloat(stakeAmount) > userBalance ||
                  parseFloat(stakeAmount) < poolStats.minimumStake
                }
                className="w-full py-3 px-4 bg-gradient-to-r from-green-500 to-emerald-600 hover:from-green-600 hover:to-emerald-700 disabled:from-gray-500 disabled:to-gray-600 disabled:cursor-not-allowed rounded-lg font-semibold transition-all duration-200 shadow-lg flex items-center justify-center space-x-2"
              >
                {loading ? (
                  <>
                    <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-white"></div>
                    <span>Staking...</span>
                  </>
                ) : (
                  <span>Stake SOL</span>
                )}
              </button>
            </div>
          )}

          {activeTab === 'unstake' && (
            <div className="space-y-4">
              <h2 className="text-2xl font-bold mb-6 flex items-center space-x-2">
                <Coins className="h-6 w-6 text-purple-400" />
                <span>Unstake Tokens</span>
              </h2>
              <div>
                <label className="block text-sm font-medium mb-2">Liquid Tokens</label>
                <input
                  type="number"
                  value={unstakeAmount}
                  onChange={e => setUnstakeAmount(e.target.value)}
                  className="w-full px-4 py-3 bg-white/10 border border-white/20 rounded-lg focus:outline-none focus:border-purple-400 text-white placeholder-gray-400"
                  placeholder="0.00"
                  step="0.000001"
                />
                <div className="text-sm text-gray-400 mt-1 text-right">
                  Available: {userLiquidTokens.toFixed(6)} Liquid Tokens
                </div>
              </div>
              <div className="flex space-x-2">
                {[0.25, 0.5, 0.75, 1].map(perc => (
                  <button
                    key={perc}
                    onClick={() => setUnstakeAmount((userLiquidTokens * perc).toFixed(6))}
                    className="flex-1 py-2 px-3 bg-white/10 hover:bg-white/20 rounded-lg text-sm transition-colors"
                  >
                    {perc === 1 ? 'Max' : `${perc * 100}%`}
                  </button>
                ))}
              </div>
              {unstakeAmount && (
                <div className="bg-white/5 rounded-lg p-3">
                  <div className="space-y-2">
                    <div className="flex justify-between text-sm">
                      <span className="text-gray-400">Gross SOL:</span>
                      <span className="text-white">{(parseFloat(unstakeAmount) * poolStats.exchangeRate).toFixed(6)}</span>
                    </div>
                    <div className="flex justify-between text-sm">
                      <span className="text-gray-400">Fee ({poolStats.feeRate}%):</span>
                      <span className="text-red-400">
                        -{(parseFloat(unstakeAmount) * poolStats.exchangeRate * poolStats.feeRate / 100).toFixed(6)}
                      </span>
                    </div>
                    <div className="border-t border-white/10 pt-2">
                      <div className="flex justify-between">
                        <span className="text-sm text-gray-400">Net SOL:</span>
                        <span className="text-lg font-semibold text-green-400">
                          {(parseFloat(unstakeAmount) * poolStats.exchangeRate * (1 - poolStats.feeRate / 100)).toFixed(6)}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              )}
              <button
                onClick={handleUnstake}
                disabled={
                  !unstakeAmount ||
                  loading ||
                  parseFloat(unstakeAmount) <= 0 ||
                  parseFloat(unstakeAmount) > userLiquidTokens
                }
                className="w-full py-3 px-4 bg-gradient-to-r from-purple-500 to-indigo-600 hover:from-purple-600 hover:to-indigo-700 disabled:from-gray-500 disabled:to-gray-600 disabled:cursor-not-allowed rounded-lg font-semibold transition-all duration-200 shadow-lg flex items-center justify-center space-x-2"
              >
                {loading ? (
                  <>
                    <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-white"></div>
                    <span>Unstaking...</span>
                  </>
                ) : (
                  <span>Unstake Tokens</span>
                )}
              </button>
            </div>
          )}

          {activeTab === 'claim' && (
            <div className="space-y-4">
              <h2 className="text-2xl font-bold mb-6 flex items-center space-x-2">
                <Percent className="h-6 w-6 text-blue-400" />
                <span>Claim Rewards</span>
              </h2>
              <div className="bg-white/5 rounded-lg p-3">
                <div className="text-sm text-gray-400">Available Rewards (est.):</div>
                <div className="text-lg font-semibold text-blue-400">
                  {(userLiquidTokens * (poolStats.interestRate / 100) * 0.01).toFixed(6)} SOL
                </div>
              </div>
              <button
                onClick={handleClaimRewards}
                disabled={loading || userLiquidTokens <= 0}
                className="w-full py-3 px-4 bg-gradient-to-r from-blue-500 to-cyan-600 hover:from-blue-600 hover:to-cyan-700 disabled:from-gray-500 disabled:to-gray-600 disabled:cursor-not-allowed rounded-lg font-semibold transition-all duration-200 shadow-lg flex items-center justify-center space-x-2"
              >
                {loading ? (
                  <>
                    <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-white"></div>
                    <span>Claiming...</span>
                  </>
                ) : (
                  <span>Claim Rewards</span>
                )}
              </button>
            </div>
          )}

          {activeTab === 'borrow' && (
            <div className="space-y-4">
              <h2 className="text-2xl font-bold mb-6 flex items-center space-x-2">
                <DollarSign className="h-6 w-6 text-yellow-400" />
                <span>Borrow SOL</span>
              </h2>
              <div>
                <label className="block text-sm font-medium mb-2">Amount (SOL)</label>
                <input
                  type="number"
                  value={borrowAmount}
                  onChange={e => setBorrowAmount(e.target.value)}
                  className="w-full px-4 py-3 bg-white/10 border border-white/20 rounded-lg focus:outline-none focus:border-purple-400 text-white placeholder-gray-400"
                  placeholder="0.00"
                  step="0.01"
                />
                <div className="text-sm text-gray-400 mt-1 text-right">
                  Max: {((userLiquidTokens * poolStats.exchangeRate * poolStats.maxLtv) / 100).toFixed(4)} SOL
                </div>
              </div>
              {borrowAmount && (
                <div className="bg-white/5 rounded-lg p-3">
                  <div className="text-sm text-gray-400">Collateral:</div>
                  <div className="text-lg font-semibold text-yellow-400">
                    {userLiquidTokens.toFixed(6)} Liquid Tokens
                  </div>
                  <div className="text-sm text-gray-400 mt-1">
                    LTV: {((parseFloat(borrowAmount) / (userLiquidTokens * poolStats.exchangeRate)) * 100).toFixed(2)}%
                  </div>
                </div>
              )}
              <button
                onClick={handleBorrow}
                disabled={
                  !borrowAmount ||
                  loading ||
                  parseFloat(borrowAmount) <= 0 ||
                  parseFloat(borrowAmount) > (userLiquidTokens * poolStats.exchangeRate * poolStats.maxLtv) / 100
                }
                className="w-full py-3 px-4 bg-gradient-to-r from-yellow-500 to-orange-600 hover:from-yellow-600 hover:to-orange-700 disabled:from-gray-500 disabled:to-gray-600 disabled:cursor-not-allowed rounded-lg font-semibold transition-all duration-200 shadow-lg flex items-center justify-center space-x-2"
              >
                {loading ? (
                  <>
                    <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-white"></div>
                    <span>Borrowing...</span>
                  </>
                ) : (
                  <span>Borrow SOL</span>
                )}
              </button>
            </div>
          )}

          {activeTab === 'repay' && (
            <div className="space-y-4">
              <h2 className="text-2xl font-bold mb-6 flex items-center space-x-2">
                <DollarSign className="h-6 w-6 text-green-400" />
                <span>Repay SOL</span>
              </h2>
              <div>
                <label className="block text-sm font-medium mb-2">Amount (SOL)</label>
                <input
                  type="number"
                  value={repayAmount}
                  onChange={e => setRepayAmount(e.target.value)}
                  className="w-full px-4 py-3 bg-white/10 border border-white/20 rounded-lg focus:outline-none focus:border-purple-400 text-white placeholder-gray-400"
                  placeholder="0.00"
                  step="0.01"
                />
                <div className="text-sm text-gray-400 mt-1 text-right">
                  Borrowed: {userVault.borrowedAmount.toFixed(4)} SOL
                </div>
              </div>
              <button
                onClick={handleRepay}
                disabled={
                  !repayAmount ||
                  loading ||
                  parseFloat(repayAmount) <= 0 ||
                  parseFloat(repayAmount) > userVault.borrowedAmount ||
                  parseFloat(repayAmount) > userBalance
                }
                className="w-full py-3 px-4 bg-gradient-to-r from-green-500 to-emerald-600 hover:from-green-600 hover:to-emerald-700 disabled:from-gray-500 disabled:to-gray-600 disabled:cursor-not-allowed rounded-lg font-semibold transition-all duration-200 shadow-lg flex items-center justify-center space-x-2"
              >
                {loading ? (
                  <>
                    <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-white"></div>
                    <span>Repaying...</span>
                  </>
                ) : (
                  <span>Repay SOL</span>
                )}
              </button>
            </div>
          )}

          {activeTab === 'leverage' && (
            <div className="space-y-4">
              <h2 className="text-2xl font-bold mb-6 flex items-center space-x-2">
                <TrendingUp className="h-6 w-6 text-purple-400" />
                <span>Leverage Long</span>
              </h2>
              <div>
                <label className="block text-sm font-medium mb-2">Borrow Amount (SOL)</label>
                <input
                  type="number"
                  value={leverageAmount}
                  onChange={e => setLeverageAmount(e.target.value)}
                  className="w-full px-4 py-3 bg-white/10 border border-white/20 rounded-lg focus:outline-none focus:border-purple-400 text-white placeholder-gray-400"
                  placeholder="0.00"
                  step="0.01"
                />
                <div className="text-sm text-gray-400 mt-1 text-right">
                  Max: {((userLiquidTokens * poolStats.exchangeRate * poolStats.maxLtv) / 100).toFixed(4)} SOL
                </div>
              </div>
              {leverageAmount && (
                <div className="bg-white/5 rounded-lg p-3">
                  <div className="text-sm text-gray-400">You will receive approximately:</div>
                  <div className="text-lg font-semibold text-purple-400">
                    {(parseFloat(leverageAmount) / poolStats.exchangeRate).toFixed(6)} Liquid Tokens
                  </div>
                  <div className="text-sm text-gray-400 mt-1">
                    LTV: {((parseFloat(leverageAmount) / (userLiquidTokens * poolStats.exchangeRate)) * 100).toFixed(2)}%
                  </div>
                </div>
              )}
              <button
                onClick={handleLeverageLong}
                disabled={
                  !leverageAmount ||
                  loading ||
                  parseFloat(leverageAmount) <= 0 ||
                  parseFloat(leverageAmount) > (userLiquidTokens * poolStats.exchangeRate * poolStats.maxLtv) / 100
                }
                className="w-full py-3 px-4 bg-gradient-to-r from-purple-500 to-indigo-600 hover:from-purple-600 hover:to-indigo-700 disabled:from-gray-500 disabled:to-gray-600 disabled:cursor-not-allowed rounded-lg font-semibold transition-all duration-200 shadow-lg flex items-center justify-center space-x-2"
              >
                {loading ? (
                  <>
                    <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-white"></div>
                    <span>Leveraging...</span>
                  </>
                ) : (
                  <span>Leverage Long</span>
                )}
              </button>
            </div>
          )}

          {activeTab === 'short' && (
            <div className="space-y-4">
              <h2 className="text-2xl font-bold mb-6 flex items-center space-x-2">
                <Coins className="h-6 w-6 text-red-400" />
                <span>Short Tokens</span>
              </h2>
              <div>
                <label className="block text-sm font-medium mb-2">Liquid Tokens</label>
                <input
                  type="number"
                  value={shortAmount}
                  onChange={e => setShortAmount(e.target.value)}
                  className="w-full px-4 py-3 bg-white/10 border border-white/20 rounded-lg focus:outline-none focus:border-purple-400 text-white placeholder-gray-400"
                  placeholder="0.00"
                  step="0.000001"
                />
                <div className="text-sm text-gray-400 mt-1 text-right">
                  Max: {((userLiquidTokens * poolStats.exchangeRate * poolStats.maxLtv) / poolStats.exchangeRate / 100).toFixed(6)} Liquid Tokens
                </div>
              </div>
              {shortAmount && (
                <div className="bg-white/5 rounded-lg p-3">
                  <div className="text-sm text-gray-400">You will receive approximately:</div>
                  <div className="text-lg font-semibold text-red-400">
                    {(parseFloat(shortAmount) * poolStats.exchangeRate).toFixed(6)} SOL
                  </div>
                  <div className="text-sm text-gray-400 mt-1">
                    LTV: {((parseFloat(shortAmount) * poolStats.exchangeRate / (userLiquidTokens * poolStats.exchangeRate)) * 100).toFixed(2)}%
                  </div>
                </div>
              )}
              <button
                onClick={handleShort}
                disabled={
                  !shortAmount ||
                  loading ||
                  parseFloat(shortAmount) <= 0 ||
                  parseFloat(shortAmount) * poolStats.exchangeRate >
                    (userLiquidTokens * poolStats.exchangeRate * poolStats.maxLtv) / 100
                }
                className="w-full py-3 px-4 bg-gradient-to-r from-red-500 to-pink-600 hover:from-red-600 hover:to-pink-700 disabled:from-gray-500 disabled:to-gray-600 disabled:cursor-not-allowed rounded-lg font-semibold transition-all duration-200 shadow-lg flex items-center justify-center space-x-2"
              >
                {loading ? (
                  <>
                    <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-white"></div>
                    <span>Shorting...</span>
                  </>
                ) : (
                  <span>Short Tokens</span>
                )}
              </button>
            </div>
          )}
        </div>

        <div className="mt-8 space-y-6">
          <div className="bg-white/5 backdrop-blur-lg rounded-2xl p-6 border border-white/10">
            <h3 className="text-xl font-bold mb-4 flex items-center space-x-2">
              <Info className="h-6 w-6 text-blue-400" />
              <span>How It Works</span>
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-6 text-sm">
              <div className="space-y-2">
                <div className="w-12 h-12 bg-purple-500/20 rounded-lg flex items-center justify-center">
                  <DollarSign className="h-6 w-6 text-purple-400" />
                </div>
                <h4 className="font-semibold text-purple-400">1. Stake SOL</h4>
                <p className="text-gray-300">
                  Deposit SOL to receive liquid tokens representing your stake.
                </p>
              </div>
              <div className="space-y-2">
                <div className="w-12 h-12 bg-green-500/20 rounded-lg flex items-center justify-center">
                  <Percent className="h-6 w-6 text-green-400" />
                </div>
                <h4 className="font-semibold text-green-400">2. Earn Interest</h4>
                <p className="text-gray-300">
                  Earn interest on your staked SOL, claimable anytime based on your liquid token share.
                </p>
              </div>
              <div className="space-y-2">
                <div className="w-12 h-12 bg-yellow-500/20 rounded-lg flex items-center justify-center">
                  <DollarSign className="h-6 w-6 text-yellow-400" />
                </div>
                <h4 className="font-semibold text-yellow-400">3. Borrow & Leverage</h4>
                <p className="text-gray-300">
                  Borrow SOL against your liquid tokens or leverage your stake to amplify returns.
                </p>
              </div>
              <div className="space-y-2">
                <div className="w-12 h-12 bg-red-500/20 rounded-lg flex items-center justify-center">
                  <Coins className="h-6 w-6 text-red-400" />
                </div>
                <h4 className="font-semibold text-red-400">4. Short & Unstake</h4>
                <p className="text-gray-300">
                  Short liquid tokens or unstake anytime to retrieve SOL plus rewards, minus fees.
                </p>
              </div>
            </div>
          </div>

          <div className="bg-white/5 backdrop-blur-lg rounded-2xl p-6 border border-white/10">
            <h3 className="text-xl font-bold mb-4">Technical Implementation</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 text-sm">
              <div>
                <h4 className="font-semibold text-purple-400 mb-3">Solana Program Features</h4>
                <ul className="space-y-2 text-gray-300">
                  <li>• Program Derived Addresses (PDAs) for security</li>
                  <li>• SPL Token integration for liquid tokens</li>
                  <li>• Interest accrual and claiming</li>
                  <li>• Borrowing and leverage with LTV limits</li>
                  <li>• Shorting mechanism</li>
                  <li>• Event emission for transparency</li>
                </ul>
              </div>
              <div>
                <h4 className="font-semibold text-purple-400 mb-3">Smart Contract Functions</h4>
                <ul className="space-y-2 text-gray-300">
                  <li>
                    • <code className="text-purple-300">initialize_pool</code> - Setup pool
                  </li>
                  <li>
                    • <code className="text-purple-300">stake</code> - Deposit SOL
                  </li>
                  <li>
                    • <code className="text-purple-300">unstake</code> - Withdraw SOL
                  </li>
                  <li>
                    • <code className="text-purple-300">claim_rewards</code> - Claim interest
                  </li>
                  <li>
                    • <code className="text-purple-300">borrow</code> - Borrow SOL
                  </li>
                  <li>
                    • <code className="text-purple-300">repay</code> - Repay loans
                  </li>
                  <li>
                    • <code className="text-purple-300">leverage_long</code> - Amplify stake
                  </li>
                  <li>
                    • <code className="text-purple-300">short</code> - Short liquid tokens
                  </li>
                </ul>
              </div>
            </div>
            <div className="mt-6 p-4 bg-blue-500/10 rounded-lg border border-blue-500/20">
              <div className="flex items-center space-x-2 mb-2">
                <ExternalLink className="h-4 w-4 text-blue-400" />
                <span className="text-blue-200 font-medium">Deployment Information</span>
              </div>
              <div className="text-sm text-gray-300 space-y-1">
                <p>
                  <strong>Network:</strong> Solana Devnet
                </p>
                <p>
                  <strong>Program ID:</strong>{' '}
                  <code className="text-purple-300 text-xs">{PROGRAM_ID}</code>
                </p>
                <p>
                  <strong>Liquid Token Mint:</strong>{' '}
                  <code className="text-purple-300 text-xs">{liquidTokenMint}</code>
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default LiquidStakingApp;


