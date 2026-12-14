import { type Contract, type Market } from './market';

// A frozen practice session. Samples are authored scenarios, not exchange quotes.
const mint = '#52e4c4';
const iris = '#8b94ff';
function deadline(id: string, end: string, chance: number, change: number, volume: number, color = mint): Contract {
	const closes = `${end}-01-01T00:00:00Z`;
	return {
		id: `${id}-${end}`,
		label: `Before ${end}`,
		closes,
		chance,
		change,
		volume,
		color,
		yes: chance,
		no: Math.min(99, 100 - chance + (chance < 10 ? 1 : 2)),
	};
}

const opened = '2026-01-01T00:00:00Z';
export const markets: Market[] = [
	{
		slug: 'openai-ceo',
		category: 'Companies',
		title: 'Will OpenAI replace Sam Altman as CEO?',
		opened,
		contracts: [deadline('openai', '2027', 5, -1, 128410, iris), deadline('openai', '2028', 32, 3, 81660)],
		brief: 'Each deadline settles separately. An interim appointment alone does not count.',
		about:
			'A change in leadership can happen in stages. These contracts ask when OpenAI will first name a permanent chief executive other than Sam Altman. A transition in 2027 would settle the first contract No and the second Yes.',
		rule: 'Yes if OpenAI publicly announces that a different person has taken office as permanent CEO before the selected deadline. A temporary leave, a change of title without a successor or an acting appointment does not qualify. Otherwise, No.',
		source: { label: 'OpenAI News', url: 'https://openai.com/news/' },
	},
	{
		slug: 'bitcoin-150k',
		category: 'Crypto',
		title: 'Will Bitcoin reach $150,000?',
		opened,
		contracts: [deadline('btc', '2027', 16, 3, 294810, iris), deadline('btc', '2028', 64, 5, 126890)],
		brief: 'The daily close counts, not an intraday high.',
		about:
			'Bitcoin trades around the clock and the same trade can print at different prices across exchanges. This market uses one exchange and one closing time.',
		rule: 'Yes if a completed UTC daily BTC-USD candle on Coinbase Exchange closes at or above $150,000 after trading opens and before the selected deadline. Otherwise, No.',
		source: { label: 'Coinbase Exchange', url: 'https://exchange.coinbase.com/trade/BTC-USD' },
	},
	{
		slug: 'lunar-landing',
		category: 'Science',
		title: 'Will astronauts land on the Moon again?',
		opened,
		contracts: [deadline('lunar', '2028', 34, 2, 96184, iris), deadline('lunar', '2029', 73, 1, 80428)],
		brief: 'The crew must reach the lunar surface. A flyby or an uncrewed landing is not enough.',
		about:
			'A crewed mission can orbit the Moon without touching down. Here the milestone is a landing, regardless of the country or vehicle that gets there first.',
		rule: 'Yes if NASA confirms at least one person landed on the lunar surface after the opening date and before the selected deadline. The landing time determines the result. Otherwise, No.',
		source: { label: 'NASA', url: 'https://www.nasa.gov/humans-in-space/artemis/' },
	},
	{
		slug: 'apple-foldable',
		category: 'Tech',
		title: 'Will Apple ship a foldable iPhone?',
		opened,
		contracts: [deadline('fold', '2027', 9, -1, 76308, iris), deadline('fold', '2028', 56, 6, 38482)],
		brief: 'Shipping to customers counts. An announcement or pre-order does not.',
		about:
			'These contracts distinguish the announcement of a device from the day it reaches retail customers. A hinged case around two separate screens does not count.',
		rule: 'Yes if Apple releases an iPhone with a continuous folding display to retail customers in the US before the selected deadline. Otherwise, No.',
		source: { label: 'Apple Newsroom', url: 'https://www.apple.com/newsroom/' },
	},
	{
		slug: 'fed-rate-cut',
		category: 'Economy',
		title: 'Will the Fed lower interest rates?',
		opened: '2026-12-01T00:00:00Z',
		contracts: [{ ...deadline('fed', '2027', 24, -3, 195204), label: 'Q1 2027', closes: '2027-04-01T00:00:00Z' }],
		brief: 'A lower upper bound for the federal funds target range counts as a cut.',
		about:
			'The Federal Open Market Committee sets a target range for the federal funds rate. This market compares official decisions, not changes in market yields.',
		rule: 'Yes if the FOMC announces a reduction in the upper bound of its federal funds target range during the first quarter of 2027. Otherwise, No.',
		source: { label: 'Federal Reserve', url: 'https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm' },
	},
	{
		slug: 'marathon',
		category: 'Sports',
		title: 'Will a runner break two hours in an official marathon?',
		opened,
		contracts: [deadline('run', '2027', 12, 1, 76322, iris), deadline('run', '2028', 32, 2, 40219)],
		brief: 'Only a record-eligible race qualifies.',
		about:
			'An exhibition can use rotating pacemakers or other assistance that disqualifies the performance from official world records. The distinction here is eligibility.',
		rule: 'Yes if World Athletics recognizes a time below 2:00:00 in a record-eligible marathon run after this market opens and before the selected deadline. Otherwise, No.',
		source: { label: 'World Athletics', url: 'https://worldathletics.org/records' },
	},
	{
		slug: 'top-film',
		category: 'Culture',
		title: 'Will a new film earn $2 billion worldwide?',
		opened,
		contracts: [deadline('film', '2027', 31, 5, 58220, iris), deadline('film', '2028', 68, 3, 33674)],
		brief: 'Only the worldwide theatrical gross of a single release counts.',
		about:
			'Ticket revenue is counted across territories in US dollars. Streaming rights, home entertainment sales and merchandise are not included.',
		rule: 'Yes if Box Office Mojo reports a worldwide theatrical gross of at least $2 billion for a film first released after this market opens and before the deadline, with the threshold reached before that deadline. Otherwise, No.',
		source: { label: 'Box Office Mojo', url: 'https://www.boxofficemojo.com/' },
	},
	{
		slug: 'record-heat',
		category: 'Climate',
		title: 'Will 2026 be the hottest year on record?',
		opened,
		contracts: [
			{ ...deadline('heat', '2027', 42, -1, 47212), label: 'Annual record', closes: '2027-02-01T00:00:00Z' },
		],
		brief: 'This market follows the first published annual ranking, not a seasonal estimate.',
		about:
			'Global temperature records depend on the dataset and the period used to calculate averages. We use the annual ERA5 result from Copernicus.',
		rule: 'Yes if the first Copernicus annual summary for 2026 names it the warmest year on record outright. A tie, a lower rank or no result by the end of January 2027 settles No.',
		source: { label: 'Copernicus Climate Change Service', url: 'https://climate.copernicus.eu/' },
	},
	{
		slug: 'reusable-rocket',
		category: 'Science',
		title: 'Will a Starship vehicle fly to orbit twice?',
		opened,
		contracts: [deadline('ship', '2027', 11, 3, 32684, iris), deadline('ship', '2028', 53, 4, 85770)],
		brief: 'Reusing a booster alone does not qualify. Both flights must use the same upper stage.',
		about:
			'Reusable launch systems involve two distinct vehicles. This question concerns the upper stage that reaches orbit, not the booster that lifts it off the pad.',
		rule: 'Yes if SpaceX confirms that the same Starship upper stage completed at least one full Earth orbit on each of two separate flights before the deadline. Otherwise, No.',
		source: { label: 'SpaceX launches', url: 'https://www.spacex.com/launches/' },
	},
	{
		slug: 'ai-supercomputer',
		category: 'Tech',
		title: 'Will a supercomputer reach 5 exaflops?',
		opened,
		contracts: [deadline('hpc', '2028', 26, -1, 35142, iris), deadline('hpc', '2029', 62, 5, 20910)],
		brief: 'The measured HPL result matters, not the advertised peak performance.',
		about:
			'TOP500 ranks supercomputers using the High Performance Linpack benchmark. The same system can have a much higher theoretical peak speed.',
		rule: 'Yes if a TOP500 list published before the selected deadline includes a system with an Rmax of at least 5,000 petaflops. Otherwise, No.',
		source: { label: 'TOP500', url: 'https://top500.org/lists/top500/' },
	},
];

export const categories = Array.from(new Set(markets.map((m) => m.category)));
export const contracts = markets.flatMap((m) => m.contracts);
export const urlFor = (market: Market) => (market.slug === markets[0].slug ? '/app/' : `/app/${market.slug}/`);
export const categoryURL = (category: string) => `/app/markets/?category=${encodeURIComponent(category)}`;
export const volume = (event: Market) => event.contracts.reduce((sum, c) => sum + c.volume, 0);
