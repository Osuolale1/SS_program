import React from 'react';
import { useWalletModal } from '@solana/wallet-adapter-react-ui';
import { useWallet } from '../hooks/useWallet';
import { PublicKey } from '@solana/web3.js';

export const WalletConnectButton: React.FC = () => {
    const { connected, publicKey, disconnect, balance } = useWallet();
    const { setVisible } = useWalletModal();

    const handleConnect = () => {
        setVisible(true);
    };

    const handleDisconnect = () => {
        disconnect();
    };

    const formatAddress = (address: PublicKey) => {
        const str = address.toString();
        return `${str.slice(0, 4)}...${str.slice(-4)}`;
    };

    if (connected && publicKey) {
        return (
            <div className="flex items-center space-x-4">
                <div className="text-sm text-gray-300">
                    <div className="font-medium">{formatAddress(publicKey)}</div>
                    {balance !== null && (
                        <div className="text-xs text-gray-400">
                            {balance.toFixed(4)} SOL
                        </div>
                    )}
                </div>
                <button
                    onClick={handleDisconnect}
                    className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white rounded-lg transition-colors duration-200 text-sm font-medium"
                >
                    Disconnect
                </button>
            </div>
        );
    }

    return (
        <button
            onClick={handleConnect}
            className="px-6 py-3 bg-gradient-to-r from-purple-600 to-blue-600 hover:from-purple-700 hover:to-blue-700 text-white rounded-lg transition-all duration-200 font-medium shadow-lg hover:shadow-xl transform hover:scale-105"
        >
            Connect Wallet
        </button>
    );
};
