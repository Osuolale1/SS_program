import { useWallet as useSolanaWallet } from '@solana/wallet-adapter-react';
import { useConnection } from '@solana/wallet-adapter-react';
import { useState, useEffect } from 'react';
import { LAMPORTS_PER_SOL } from '@solana/web3.js';

export const useWallet = () => {
    const { publicKey, sendTransaction, connected, disconnect, select, wallet, wallets } = useSolanaWallet();
    const { connection } = useConnection();
    const [balance, setBalance] = useState<number | null>(null);
    const [loading, setLoading] = useState(false);

    // Fetch wallet balance
    useEffect(() => {
        if (!publicKey || !connection) {
            setBalance(null);
            return;
        }

        const fetchBalance = async () => {
            try {
                const balance = await connection.getBalance(publicKey);
                setBalance(balance / LAMPORTS_PER_SOL);
            } catch (error) {
                console.error('Error fetching balance:', error);
                setBalance(null);
            }
        };

        fetchBalance();
        
        // Subscribe to balance changes
        const id = connection.onAccountChange(publicKey, (accountInfo) => {
            setBalance(accountInfo.lamports / LAMPORTS_PER_SOL);
        });

        return () => {
            connection.removeAccountChangeListener(id);
        };
    }, [publicKey, connection]);

    // Get available wallets
    const availableWallets = wallets.map(wallet => ({
        name: wallet.adapter.name,
        url: wallet.adapter.url,
        icon: wallet.adapter.icon,
        adapter: wallet.adapter
    }));

    return {
        publicKey,
        sendTransaction,
        connected,
        disconnect,
        select,
        wallet,
        balance,
        loading,
        setLoading,
        availableWallets,
        connection
    };
};
