export const covers = [
	{ id: 'vault-offers-and-share-time', art: 'discs', topic: 'Vaults' },
	{ id: 'which-block-decides-the-market', art: 'blocks', topic: 'Oracles' },
	{ id: 'what-the-next-share-costs', art: 'steps', topic: 'Pricing' },
	{ id: 'vault-prices-in-a-moving-market', art: 'wave', topic: 'Pricing' },
	{ id: 'what-a-wallet-sends', art: 'messages', topic: 'Wallets' },
	{ id: 'when-a-vault-position-can-disappear', art: 'rings', topic: 'Vaults' },
	{ id: 'lp-vault-last-one-out', art: 'coins', topic: 'Vaults' },
	{ id: 'best-amm-sale-split', art: 'split', topic: 'Pricing' },
	{ id: 'porting-fullmath-muldiv', art: 'lattice', topic: 'Math' },
	{ id: 'multicall-ran-as-the-router', art: 'relay', topic: 'Routing' },
	{ id: 'vault-redesign-decisions', art: 'twist', topic: 'Vaults' },
	{ id: 'storage-proof-settlement', art: 'proof', topic: 'Oracles' },
	{ id: 'polymarket-payouts-conditional-tokens', art: 'twins', topic: 'Settlement' },
	{ id: 'production-lp-accounting', art: 'columns', topic: 'Liquidity' },
	{ id: 'liquity-stability-pool-check', art: 'pool', topic: 'Liquidity' },
	{ id: 'claiming-early-changed-lp-payouts', art: 'orbit', topic: 'Liquidity' },
	{ id: 'the-cost-of-publishing-on-onyx', art: 'strata', topic: 'Deployment' },
	{ id: 'when-a-buy-creates-a-second-position', art: 'fork', topic: 'Routing' },
	{ id: 'what-a-vault-claim-pays', art: 'balance', topic: 'Vaults' },
	{ id: 'reconstructing-a-position-from-events', art: 'sequence', topic: 'Accounting' },
	{ id: 'what-a-trade-simulation-can-tell-you', art: 'trace', topic: 'Wallets' },
	{ id: 'one-header-many-markets', art: 'fan', topic: 'Oracles' },
];

export function findCover(id: string) {
	return covers.find((cover) => cover.id === id);
}
