import { readFileSync } from 'fs';
import fixture from 'src/__tests__/chain/serializer.fixture.json';
import {
  describeOperations,
  OperationSummary,
  understandsAll,
} from 'src/dialog/utils/operation-summary.utils';

const messages: Record<string, { message: string }> = JSON.parse(
  readFileSync('public/_locales/en/messages.json', 'utf8'),
);

const describeOne = (operation: unknown, signer = 'alice', toPower?: (vests: string) => string) => {
  const summaries = describeOperations([operation], signer, toPower);
  expect(summaries).toHaveLength(1);
  return summaries[0];
};
const value = (summary: OperationSummary, label: string) =>
  summary.rows.find((row) => row.label === label)?.value;
const expectNotUnderstood = (summary: OperationSummary) => {
  expect(summary.understood).toBe(false);
  expect(summary.title).toBe("Can't describe this action");
  expect(summary.warning).toContain("can't tell what this does");
};

describe('describing what gets signed', () => {
  beforeEach(() => {
    chrome.i18n.getMessage = jest.fn((key: string, substitutions?: string[]) =>
      (substitutions ?? []).reduce(
        (text, substitution, index) =>
          text.split(`$${index + 1}`).join(substitution),
        messages[key]?.message ?? `missing message: ${key}`,
      ),
    ) as never;
  });

  describe('social actions', () => {
    it.each([
      [7500, 'Like at 75%'],
      [100, 'Like at 1%'],
      [-2500, 'Downvote at 25%'],
      [0, 'Take back your vote'],
    ])('a vote of %d', (weight, title) => {
      const summary = describeOne([
        'vote',
        { voter: 'alice', author: 'bobby', permlink: 'a-post', weight },
      ]);
      expect(summary.title).toBe(title);
      expect(value(summary, 'Post')).toBe('@bobby/a-post');
      expect(summary.understood).toBe(true);
    });

    it('a follow, a mute and an unfollow', () => {
      const follow = (what: string[]) => [
        'custom_json',
        {
          required_auths: [],
          required_posting_auths: ['alice'],
          id: 'follow',
          json: JSON.stringify([
            'follow',
            { follower: 'alice', following: 'bobby', what },
          ]),
        },
      ];
      expect(describeOne(follow(['blog'])).title).toBe('Follow @bobby');
      expect(describeOne(follow(['ignore'])).title).toBe('Mute @bobby');
      expect(describeOne(follow([])).title).toBe(
        'Stop following or muting @bobby',
      );
    });

    it('never says follow when the json follows on behalf of someone else', () => {
      expectNotUnderstood(
        describeOne([
          'custom_json',
          {
            required_auths: [],
            required_posting_auths: ['alice'],
            id: 'follow',
            json: JSON.stringify([
              'follow',
              { follower: 'mallory', following: 'bobby', what: ['blog'] },
            ]),
          },
        ]),
      );
    });

    it('a portal action', () => {
      const summary = describeOne([
        'custom_json',
        {
          required_auths: [],
          required_posting_auths: ['alice'],
          id: 'community',
          json: JSON.stringify([
            'setRole',
            { community: 'portal-169096', account: 'bobby', role: 'mod' },
          ]),
        },
      ]);
      expect(summary.title).toBe("Set someone's role in a portal");
      expect(value(summary, 'Portal')).toBe('portal-169096');
      expect(value(summary, 'Account')).toBe('@bobby');
      expect(value(summary, 'Role')).toBe('mod');
    });

    it.each([
      ['an unknown custom json', 'some-game', '{"move":"north"}'],
      ['json that does not parse', 'follow', '{nope'],
      ['an unknown follow action', 'follow', '["block",{}]'],
      ['an unknown portal action', 'community', '["burn",{"community":"portal-1"}]'],
    ])('%s is not understood', (_, id, json) => {
      expectNotUnderstood(
        describeOne([
          'custom_json',
          { required_auths: [], required_posting_auths: ['alice'], id, json },
        ]),
      );
    });

    it.each([['constructor'], ['toString'], ['__proto__']])(
      'a portal action named %s, an object’s built-in name, is not understood',
      (action) => {
        expectNotUnderstood(
          describeOne([
            'custom_json',
            {
              required_auths: [],
              required_posting_auths: ['alice'],
              id: 'community',
              json: JSON.stringify([
                action,
                { community: 'portal-1', account: 'bobby', permlink: 'p' },
              ]),
            },
          ]),
        );
      },
    );

    it('a custom json signed by several accounts is not understood', () => {
      expectNotUnderstood(
        describeOne([
          'custom_json',
          {
            required_auths: ['alice'],
            required_posting_auths: ['bobby'],
            id: 'follow',
            json: '["follow",{"follower":"alice","following":"bobby","what":[]}]',
          },
        ]),
      );
    });
  });

  // As Pixtopia sends them: `gameOperation` in its `src/lib/game/moves.ts`, actions from its Pixholm screens.
  describe('Pixholm moves', () => {
    const move = (
      actions: unknown,
      changes: Record<string, unknown> = {},
      json = JSON.stringify({ v: 1, do: actions }),
    ) => [
      'custom_json',
      {
        required_auths: [],
        required_posting_auths: ['alice'],
        id: 'pixtopia.game',
        json,
        ...changes,
      },
    ];

    it('founding an island says so, and names the game', () => {
      const summary = describeOne(move([['found', {}]]));
      expect(summary.understood).toBe(true);
      expect(summary.title).toBe('Found your island');
      expect(value(summary, 'Game')).toBe('Pixholm');
      expect(summary.warning).toBeUndefined();
      expect(summary.actor).toBe('alice');
      expect(understandsAll([move([['found', {}]])], 'alice')).toBe(true);
    });

    it.each([
      [['found', { look: 2 }], 'Found your island'],
      [['build', { kind: 'lantern', x: 4, y: 7 }], 'Build a lantern'],
      [['build', { kind: 'flower', x: 0, y: 13 }], 'Plant a flower bed'],
      [['build', { kind: 'hut', x: 5, y: 5 }], "Build a builder's hut"],
      [['build', { kind: 'pavilion', x: 9, y: 2 }], 'Build a pavilion'],
      [['upgrade', { id: 0 }], 'Upgrade something on your island'],
      [['cancel', { id: 4 }], 'Stop work on your island'],
      [['remove', { id: 4 }], 'Remove something from your island'],
      [['move', { id: 4, x: 3, y: 8 }], 'Move something on your island'],
      [['hurry', { id: 4, hourglasses: 1 }], 'Use an hourglass'],
      [['hurry', { id: 4, hourglasses: 3 }], 'Use 3 hourglasses'],
      [['hurry', { id: 4, minutes: 1 }], 'Use a minute of sand'],
      [['hurry', { id: 4, minutes: 60001 }], 'Use 60,001 minutes of sand'],
      [['hurry', { id: 4, minutes: 1250 }], 'Use 1,250 minutes of sand'],
      [['build', { kind: 'lantern', x: 4, y: 7, facing: 'ne' }], 'Build a lantern'],
      [['turn', { id: 4, facing: 'sw' }], 'Turn something on your island'],
      [['name', { name: '' }], "Take your island's name off"],
      [['look', { slot: 'roofs', id: 'roofs-red' }], 'Change how your island looks'],
      [['look', { slot: 'garage', id: '' }], 'Change how your island looks'],
      [['sprite.rest', { id: 9, rest: 1 }], 'Rest a sprite'],
      [['sprite.rest', { id: 9, rest: 0 }], 'Bring a sprite back from rest'],
      [['sprite.swap', { a: 9, b: 12 }], 'Have two sprites trade crafts'],
      [['sprite.kind', { id: 9, kind: 'fox' }], 'Change what kind a sprite is'],
      [['sprite.kind', { id: 9, kind: '' }], 'Change what kind a sprite is'],
      [['research', { topic: 'roots' }], 'Study Deep roots'],
      [['scout', { target: 0 }], 'Send a paper crane to scout Driftwood Camp'],
      [['recall', { trip: 2 }], 'Call raiders home'],
      [['crew.invite', { account: 'bobby' }], 'Invite @bobby to your crew'],
      [['crew.leave', {}], 'Leave your crew'],
      [['crew.remove', { account: 'bobby' }], 'Remove @bobby from your crew'],
      [['crew.hand', { account: 'bobby' }], "Make @bobby your crew's founder"],
      [['crew.give', { glow: 12500 }], "Pour 12,500 glow into your crew's lighthouse"],
      [['crew.banner', { colour: 7, mark: 0 }], "Change your crew's banner"],
      [['crew.name', { name: 'Storm Petrels' }], "Change your crew's name"],
      [['front', { floor: 7, glider: 12, from: 'nw', waves: { glider: 1 }, pick: 'old' }], 'Send a raid to the Storm Front, floor 7'],
      [['front', { floor: 20, kite: 4 }], 'Send a raid to the Storm Front, floor 20'],
      [['front', { floor: 25, glider: 60 }], 'Send a raid to the Storm Front, floor 25'],
      [['front.buy', { item: 'trails-storm' }], 'Buy something with sky shards'],
      [['look', { slot: 'sails', id: 'sails-storm' }], 'Change how your island looks'],
      [['front.buy', { item: 'crown-storm' }], 'Buy something with sky shards'],
      [['look', { slot: 'crown', id: 'crown-storm' }], 'Change how your island looks'],
      [['emblem', { field: 1, pattern: 0, second: 2, mark: 46, ink: 3, coats: 0 }], 'Change your emblem'],
      [['emblem', { field: 1, pattern: 0, second: 2, mark: 47, ink: 3, coats: 0 }], 'Change your emblem'],
      [['look', { slot: 'trails', id: 'trails-eclipse' }], 'Change how your island looks'],
      [['beacon.light', { hours: 3 }], 'Light your Beacon against the Eclipse leviathan, for 3 hours of your glow'],
      [['hunt', { glider: 20, world: 1, from: 'nw' }], 'Strike the Eclipse leviathan'],
      [['raid', { target: 'bobby', spar: 1, kite: 4, from: 'nw' }], 'Spar with @bobby, with nothing won or lost'],
      [['emblem', { field: 2, pattern: 3, second: 9, mark: 19, ink: 9, coats: 1 }], 'Change your emblem'],
      [['emblem', { field: 11, pattern: 5, second: 0, mark: 29, ink: 11, coats: 0 }], 'Change your emblem'],
      [['sprite.name', { id: 9, name: '' }], 'Give a sprite back its own name'],
      [['fight', { trip: 3, home: 1 }], 'Call your raiders home from the fight'],
      [['fight', { trip: 3, plan: 1 }], 'Fight by your plan'],
      [['move', { id: 4, x: 0, y: 5, garden: 1 }], 'Move something to your sky garden'],
      [['look', { slot: 'houses', id: 'houses-fox' }], 'Change how your island looks'],
      [['look', { slot: 'houses', id: '' }], 'Change how your island looks'],
      [['look', { slot: 'houses', id: 'houses-owl', thing: 12 }], 'Change how one thing on your island looks'],
      [['look', { slot: 'roofs', id: 'roofs-red', thing: 12 }], 'Change how one thing on your island looks'],
      [['look', { slot: 'roofs', id: 'plain', thing: 12 }], 'Change how one thing on your island looks'],
      [['look', { slot: 'crystal', id: '', thing: 1 }], 'Change how one thing on your island looks'],
      [['quest', { friend: '' }], 'Drop your friend quest'],
      [['fish', {}], 'Cast a fishing line'],
      [['find', { n: 0 }], 'Pick up a lost thing'],
      [['find', { n: 2 }], 'Pick up a lost thing'],
      [['water', { account: 'bobby' }], "Water @bobby's flowers"],
      [['chart', {}], "Chart the night's stars"],
      [['cloud', { pick: 2 }], 'Open a lucky cloud'],
      [['seed.catch', {}], 'Catch a sky seed'],
      [['plant.remove', { id: 40 }], 'Pull up a plant'],
      [['plant.pick', { id: 40 }], 'Pick a grown plant'],
      [['renown.buy', { item: 'garden' }], 'Grow your sky garden with Renown'],
    ])('%j', (action, title) => {
      const summary = describeOne(move([action]));
      expect(summary.understood).toBe(true);
      expect(summary.title).toBe(title);
    });

    it('training says who and how many', () => {
      const summary = describeOne(
        move([['train', { dock: 12, kind: 'kite', count: 3 }]]),
      );
      expect(summary.title).toBe('Train raiders');
      expect(value(summary, 'Kites')).toBe('3');
    });

    it('a raid on a camp or a person says where and who goes', () => {
      const camp = describeOne(
        move([
          [
            'raid',
            { target: 4, kite: 3, balloon: 1, from: 'nw', waves: { kite: 1, balloon: 2 } },
          ],
        ]),
      );
      expect(camp.title).toBe('Send a raid on Pirate Keep');
      expect(value(camp, 'Kites')).toBe('3');
      expect(value(camp, 'Balloons')).toBe('1');
      expect(camp.rows.map((row) => row.label)).toEqual(['Game', 'Kites', 'Balloons']);
      expect(
        describeOne(move([['raid', { target: 'bobby', glider: 2 }]])).title,
      ).toBe('Send a raid on @bobby');
      const help = describeOne(
        move([['help', { target: 'bobby', airship: 1, mender: 2 }]]),
      );
      expect(help.title).toBe('Send raiders to help @bobby');
      expect(value(help, 'Airships')).toBe('1');
      expect(value(help, 'Menders')).toBe('2');
    });

    // As the war table sends them: who goes, the plan, which crews, and for the crew's great beast `great`.
    it('a hunt says which beasts and who goes', () => {
      const sky = describeOne(
        move([
          [
            'hunt',
            { kite: 11, glider: 3, from: 'se', waves: { kite: 1, glider: 2 }, pick: 'new' },
          ],
        ]),
      );
      expect(sky.understood).toBe(true);
      expect(sky.title).toBe('Hunt the beasts in your sky');
      expect(sky.rows.map((row) => row.label)).toEqual(['Game', 'Kites', 'Gliders', 'Crews']);
      expect(value(sky, 'Crews')).toBe('Least experienced first');
      expect(value(sky, 'Kites')).toBe('11');
      const great = describeOne(move([['hunt', { airship: 2, great: 1 }]]));
      expect(great.title).toBe("Hunt your crew's great beast");
      expect(value(great, 'Airships')).toBe('2');
      // A raid's crews can be picked the same way.
      expect(describeOne(move([['raid', { target: 1, kite: 2, pick: 'old' }]])).understood).toBe(true);
    });

    // As the fight's screen sends them (Pixtopia's `fight-view.tsx`): craft in, the drops counted by kind.
    it('craft sent into a fight are counted by kind, with any orders to crews of rank', () => {
      const drops = describeOne(
        move([
          [
            'fight',
            {
              trip: 7,
              drops: [
                ['kite', 3, -160, 0],
                ['kite', 2, 32, -160],
                ['balloon', 1, 1792, -1792],
              ],
            },
          ],
        ]),
      );
      expect(drops.title).toBe('Send craft into the fight');
      expect(drops.rows.map((row) => row.label)).toEqual(['Game', 'Kites', 'Balloons']);
      expect(value(drops, 'Kites')).toBe('5');
      const told = describeOne(
        move([['fight', { trip: 7, drops: [['glider', 3, 0, 0]], aim: [['glider', 4]], ace: ['spark'] }]]),
      );
      expect(told.title).toBe('Send craft into the fight');
      expect(value(told, 'Go for it')).toBe('Gliders');
      expect(value(told, 'All out')).toBe('Spark drones');
      const orders = describeOne(
        move([['fight', { trip: 7, aim: [['kite', 0], ['balloon', 255]] }]]),
      );
      expect(orders.title).toBe('Give orders in the fight');
      expect(value(orders, 'Go for it')).toBe('Kites, Balloons');
    });

    // As the place mode sends them (Pixtopia's `pixholm-screen.tsx`): cottages and decor on the sky garden's tiles.
    it('building on the sky garden says where', () => {
      const built = describeOne(move([['build', { kind: 'cottage', x: 5, y: 5, facing: 'ne', garden: 1 }]]));
      expect(built.understood).toBe(true);
      expect(built.title).toBe('Build a cottage');
      expect(value(built, 'Where')).toBe('Your sky garden');
      expect(value(describeOne(move([['build', { kind: 'cottage', x: 5, y: 5 }]])), 'Where')).toBeUndefined();
      const sown = describeOne(move([['seed.plant', { kind: 'glowvine', x: 0, y: 3, garden: 1 }]]));
      expect(sown.title).toBe('Plant a sky seed');
      expect(sown.rows.map((row) => row.label)).toEqual(['Game', 'Seed', 'Where']);
      expect(value(sown, 'Seed')).toBe('Glowvine');
      const onLand = describeOne(move([['seed.plant', { kind: 'moonlily', x: 13, y: 0 }]]));
      expect(onLand.rows.map((row) => row.label)).toEqual(['Game', 'Seed']);
    });

    it.each([
      ['observatory', 'Build an observatory'],
      ['lodge', "Build an explorers' lodge"],
      ['glasshouse', 'Build a glasshouse'],
    ])('names a %s on the land and in the garden', (kind, title) => {
      for (const where of [{}, { garden: 1 }]) {
        const summary = describeOne(move([['build', { kind, x: 2, y: 3, facing: 'ne', ...where }]]));
        expect(summary.title).toBe(title);
        expect(value(summary, 'Where')).toBe('garden' in where ? 'Your sky garden' : undefined);
      }
    });

    it('counts rearranged things, keeping the two grids apart', () => {
      expect(describeOne(move([['arrange', { things: [[4, 5, 5]] }]])).title).toBe('Rearrange one thing on your island');
      expect(describeOne(move([['arrange', { things: [[4, 5, 5], [6, 5, 5, 1]] }]])).title).toBe('Rearrange 2 things on your island');
    });

    it('names the seed planted in a glasshouse pot', () => {
      const sown = describeOne(move([['seed.plant', { kind: 'sunbell', pot: 1 }]]));
      expect(sown.title).toBe('Plant a sky seed in a glasshouse pot');
      expect(value(sown, 'Seed')).toBe('Sunbell');
    });

    it.each([
      ['cancel', {}, 'Stop work on your island'],
      ['hurry', { minutes: 30 }, 'Use 30 minutes of sand'],
      ['hurry', { hourglasses: 1 }, 'Use an hourglass'],
    ])('names the Almanac study for %s', (action, amount, title) => {
      const summary = describeOne(move([[action, { id: 4, topic: 'tailwind', ...amount }]]));
      expect(summary.title).toBe(title);
      expect(value(summary, 'Study')).toBe('Tailwind');
    });

    it.each([
      ['treehouse', 'Treehouse hangar'], ['pirate', 'Pirate dock'], ['cloud', 'Cloud harbour'],
      ['clockwork', 'Clockwork works'], ['crystal', 'Crystal hangar'],
    ])('names the %s garage', (garage, name) => {
      const id = `garage-${garage}`;
      expect(value(describeOne(move([['look', { id, slot: 'garage' }]])), 'Look')).toBe(name);
      const purchase = describeOne(move([['renown.buy', { item: id }]]));
      if (garage === 'crystal') expect(value(purchase, 'Look')).toBe(name);
      else expectNotUnderstood(purchase);
    });

    it.each([
      'Mistral Shoals', 'Bramble Heights', 'Beacon Wreck', 'Cannon Row', 'Corsair Citadel',
      'Gale Narrows', 'Hollow Tor', 'Bellwether Cay', 'Ironclad Reach', 'Reaver Bastion',
    ].map((camp, i) => [camp, 5 + i] as const))('scouts and raids %s', (camp, target) => {
      expect(describeOne(move([['scout', { target, pick: 'old' }]])).title).toBe(`Send a paper crane to scout ${camp}`);
      const raid = describeOne(move([['raid', { target, kite: 2, balloon: 0 }]]));
      expect(raid.title).toBe(`Send a raid on ${camp}`);
      expect(raid.rows.map(({ label }) => label)).toEqual(['Game', 'Kites']);
    });

    it('ships sent to a harbour name it as the world map does, and say who goes', () => {
      const watch = describeOne(move([['keep', { harbour: 5, crane: 0, kite: 10, airship: 4, glider: 0 }]]));
      expect(watch.understood).toBe(true);
      expect(watch.title).toBe('Send ships to stand watch at Pearl Shoals');
      expect(watch.rows).toEqual([
        { label: 'Game', value: 'Pixholm' },
        { label: 'Kites', value: '10' },
        { label: 'Airships', value: '4' },
      ]);
      const raid = describeOne(move([['keep', { harbour: 0, raid: 1, glider: 15, airship: 6, pick: 'new' }]]));
      expect(raid.title).toBe('Send ships to take Lantern Reach (the Lighthouse) at the next tide');
      expect(value(raid, 'Crews')).toBe('Least experienced first');
      expect(describeOne(move([['keep', { harbour: 6, raid: 1, kite: 1 }]])).title).toBe('Send ships to take Moonwake at the next tide');
    });

    it('shows who gains or loses officer duty and which crew a war is against', () => {
      for (const [params, title] of [
        [{ account: 'bobby' }, 'Make a crew member an officer'],
        [{ account: 'bobby', off: 1 }, 'Remove a crew member from officer duty'],
      ] as const) {
        const officer = describeOne(move([['crew.officer', params]]));
        expect(officer.title).toBe(title);
        expect(value(officer, 'Account')).toBe('@bobby');
      }
      const war = describeOne(move([['crew.war', { crew: " Wren's Lot " }]]));
      expect(war.title).toBe('Declare war on another crew');
      expect(value(war, 'Crew')).toBe("Wren's Lot");
      expect(describeOne(move([['crew.peace', {}]])).title).toBe('Offer or accept peace with the opposing crew');
      expect(describeOne(move([['crew.peace', { off: 1 }]])).title).toBe("Withdraw your crew's peace offer");
    });

    it('sends a war fleet by berths and calls its trip home', () => {
      const fleet = describeOne(move([['crew.fleet', { glider: 15, cloudship: 5, kite: 0, pick: 'old' }]]));
      expect(fleet.title).toBe("Send a fleet to your crew's next war battle");
      expect(fleet.rows).toEqual([
        { label: 'Game', value: 'Pixholm' }, { label: 'Gliders', value: '15' },
        { label: 'Cloudships', value: '5' }, { label: 'Crews', value: 'Most experienced first' },
      ]);
      expect(describeOne(move([['crew.fleet', { mender: 10 }]])).understood).toBe(true);
      expect(describeOne(move([['recall', { trip: 7 }]])).title).toBe('Call raiders home');
    });

    it('names the permanent knack, the cost of healing and the sprite receiving it', () => {
      for (const [knack, name] of Object.entries({
        sapper: 'Sapper', marksman: 'Marksman', fleet: 'Fleet', hardy: 'Hardy', steady: 'Steady', quick: 'Quick hands',
      })) {
        const learned = describeOne(move([['sprite.knack', { id: 9, knack }]]));
        expect(learned.title).toBe('Give sprite 9 a permanent knack');
        expect(value(learned, 'Knack')).toBe(name);
      }
      expect(describeOne(move([['sprite.mend', { id: 9 }]])).title).toBe('Heal sprite 9 with 30 minutes of sand');
    });

    it('shows each sprite with its weapon, pack and team, and what the squad takes along', () => {
      const sent = describeOne(move([['mission.start', {
        mission: 'high-crags', squad: [7, 2, 9, 4, 8, 3], roles: 'gmlfon', packs: '-vbcs-', teams: 'aababb', supplies: 'bpph',
      }]]));
      expect(sent.title).toBe('Send a squad on a mission');
      expect(sent.rows).toEqual([
        { label: 'Game', value: 'Pixholm' },
        { label: 'Mission', value: 'The high crags' },
        { label: 'Squad', value: '6 sprites' },
        { label: 'Sprite 7', value: 'Club and shield (Guard), No pack, Team A' },
        { label: 'Sprite 2', value: 'Dew flask (Medic), Bark vest, Team A' },
        { label: 'Sprite 9', value: 'Thistle sling, Dandelion boots, Team B' },
        { label: 'Sprite 4', value: 'Pepper pot, Leaf cloak, Team A' },
        { label: 'Sprite 8', value: 'Conker mortar, Satchel, Team B' },
        { label: 'Sprite 3', value: 'Burr net, No pack, Team B' },
        { label: 'Supplies', value: 'Seed bomb, Puffball, Puffball, Honey pot' },
      ]);
      const allShooters = describeOne(move([['mission.start', {
        mission: 'meadow-camp', squad: [1, 2, 3, 4, 5], roles: 'sssss', teams: 'bbbbb', supplies: 'ssdd',
      }]]));
      expect(value(allShooters, 'Sprite 5')).toBe('Pea-shooter');
      expect(value(allShooters, 'Supplies')).toBe('Pot of sap, Pot of sap, Dewdrop, Dewdrop');
      const alone = describeOne(move([['mission.start', { mission: 'bramble-hollow', squad: [5] }]]));
      expect(value(alone, 'Mission')).toBe('The bramble hollow');
      expect(value(alone, 'Squad')).toBe('One sprite');
      expect(value(alone, 'Sprite 5')).toBe('Pea-shooter');
    });

    it('shows the price and quantity of every mission shop purchase', () => {
      for (const [item, price, name] of [
        ['kit-weapon-pepper', 40, 'Pepper pot'], ['kit-weapon-net', 60, 'Burr net'],
        ['kit-weapon-mortar', 100, 'Conker mortar'], ['kit-pack-cloak', 40, 'Leaf cloak'],
        ['kit-pack-satchel', 50, 'Satchel'], ['supply-bomb', 12, 'Seed bomb × 3'],
        ['supply-puff', 12, 'Puffball × 3'], ['supply-sap', 9, 'Pot of sap × 3'],
        ['supply-honey', 15, 'Honey pot × 3'], ['supply-dew', 16, 'Dewdrop × 2'],
      ]) {
        const bought = describeOne(move([['renown.buy', { item }]]));
        expect(bought.title).toBe(`Spend ${price} Renown at the mission shop`);
        expect(value(bought, 'Item')).toBe(name);
      }
    });

    it('a part of a mission handed in says which part and how long it was played', () => {
      const orders = 'sM16121rM2118gG01xG059G059G052H12H12W3M250o';
      const part = describeOne(move([['mission.hand', { phase: 0, ticks: 1000, orders, print: '33a2ef2dc8eaacbf' }]]));
      expect(part.understood).toBe(true);
      expect(part.title).toBe("Hand in part 1 of your squad's mission");
      expect(value(part, 'Played')).toBe('1:40');
      const last = describeOne(move([['mission.hand', { phase: 2, ticks: 346, orders: '', stop: 1 }]]));
      expect(last.title).toBe("Hand in part 3 and end your squad's mission");
      expect(value(last, 'Played')).toBe('0:34');
      const hand = (orders: string) => describeOne(move([['mission.hand', { phase: 1, ticks: 1400, orders }]]));
      expect(hand('3W2M0a0c5W00P0a0c0W1rA0a0c0L0a0c0D').understood).toBe(true);
      // 480 orders and 5,280 characters, both engine 8 limits.
      const longest = '100W01M0000100W02P0000'.repeat(240);
      expect(longest).toHaveLength(5280);
      expect(hand(longest).understood).toBe(true);
      expectNotUnderstood(hand('1' + longest));
    });

    it.each([
      '0W0S', '0W00S', '0W1S0W01D', '0WgS', '0W1sS', '0W1', '0W1W2S',
      'S', '00S', '10000S', '0X', '1M001', '1G0', '1H', '0D0', '0A000X',
      '2P0aSc', '2L00', '0S\n', 'a'.repeat(4800), '0S'.repeat(481),
    ])('keeps a malformed mission order stream raw (%#)', (orders) => {
      expectNotUnderstood(describeOne(move([['mission.hand', { phase: 0, ticks: 1000, orders }]])));
    });

    it('Season 2’s Renown shop: its looks, what sprites wear and the avatar’s extras', () => {
      for (const [item, name] of [
        ['flowers-snowdrop', 'Snowdrop flowers'],
        ['crystal-orchid', 'Orchid crystal'],
        ['lanterns-firefly', 'Firefly lantern glow'],
      ]) {
        const bought = describeOne(move([['renown.buy', { item }]]));
        expect(bought.title).toBe('Buy a look with Renown');
        expect(value(bought, 'Look')).toBe(name);
        const slot = item.split('-')[0];
        expect(describeOne(move([['look', { slot, id: item }]])).title).toBe('Change how your island looks');
        expect(describeOne(move([['look', { slot, id: item, thing: 4 }]])).title).toBe('Change how one thing on your island looks');
      }
      for (const [item, slot, name] of [
        ['wear-holly', 'head', 'Holly crown'],
        ['wear-monocle', 'face', 'Monocle'],
        ['wear-snowcape', 'back', 'Snow cape'],
        ['wear-nightcape', 'back', 'Night cape'],
      ]) {
        const bought = describeOne(move([['renown.buy', { item }]]));
        expect(bought.title).toBe('Buy something for sprites to wear with Renown');
        expect(value(bought, 'Item')).toBe(name);
        const dressed = describeOne(move([['sprite.dress', { id: 3, [slot]: item }]]));
        expect(dressed.title).toBe('Dress a sprite');
        expect(dressed.rows.map((one) => one.value)).toContain(name);
      }
      expectNotUnderstood(describeOne(move([['sprite.dress', { id: 3, head: 'wear-monocle' }]])));
      for (const [item, name] of [
        ['avatar-scene-snowfall', 'Snowfall backdrop'],
        ['avatar-scene-aurora', 'Aurora backdrop'],
        ['avatar-frame-gold', 'Gold frame'],
        ['avatar-frame-frost', 'Frost frame'],
        ['avatar-frame-ember', 'Ember frame'],
        ['avatar-frame-prism', 'Prism frame'],
        ['avatar-ink-gold', 'Gold name colour'],
        ['avatar-ink-frost', 'Frost name colour'],
        ['avatar-ink-rose', 'Rose name colour'],
        ['avatar-ink-jade', 'Jade name colour'],
        ['avatar-ink-violet', 'Violet name colour'],
      ]) {
        const bought = describeOne(move([['renown.buy', { item }]]));
        expect(bought.understood).toBe(true);
        expect(bought.title).toBe('Buy something for your avatar with Renown');
        expect(value(bought, 'Item')).toBe(name);
      }
      for (const item of ['avatar-frame-moon', 'avatar-scene-', 'avatar-ink-toString', 'flowers-orchid']) {
        expectNotUnderstood(describeOne(move([['renown.buy', { item }]])));
      }
    });

    it('reads Season 2 emblems and banners and the beasts’ earned marks', () => {
      for (const mark of [30, 33, 34, 45]) {
        expect(describeOne(move([['emblem', { field: 11, pattern: 11, second: 0, mark, ink: 11, coats: 1 }]])).title).toBe('Change your emblem');
      }
      expect(describeOne(move([['crew.banner', { colour: 11, mark: 35 }]])).title).toBe("Change your crew's banner");
      expect(describeOne(move([['help', { target: 'bobby', kite: 1, pick: 'new' }]])).title).toBe('Send raiders to help @bobby');
    });

    it('a friend’s quest names the friend', () => {
      const quest = describeOne(move([['quest', { friend: 'fox' }]]));
      expect(quest.title).toBe("Take a friend's quest");
      expect(value(quest, 'Friend')).toBe('Bracken');
    });

    // As the Today box and the wardrobe send them (`today-box.tsx`, `dressPlan` in Pixtopia's `pixholm/wardrobe.ts`).
    it('what Renown buys is named', () => {
      const wear = describeOne(move([['renown.buy', { item: 'wear-flowers' }]]));
      expect(wear.title).toBe('Buy something for sprites to wear with Renown');
      expect(value(wear, 'Item')).toBe('Flower crown');
      const look = describeOne(move([['renown.buy', { item: 'lanterns-ember' }]]));
      expect(look.title).toBe('Buy a look with Renown');
      expect(value(look, 'Look')).toBe('Ember lantern glow');
    });

    it('dressing a sprite says what each part becomes', () => {
      const dressed = describeOne(
        move([['sprite.dress', { id: 9, coat: 2, head: 'wear-crown', face: '', back: 'wear-wings' }]]),
      );
      expect(dressed.title).toBe('Dress a sprite');
      expect(dressed.rows).toEqual([
        { label: 'Game', value: 'Pixholm' },
        { label: 'Coat', value: 'Mint' },
        { label: 'Head', value: 'Golden crown' },
        { label: 'Face', value: 'Nothing' },
        { label: 'Body', value: 'Fairy wings' },
      ]);
      expect(value(describeOne(move([['sprite.dress', { id: 9, coat: -1 }]])), 'Coat')).toBe('As chance has it');
      expect(value(describeOne(move([['sprite.dress', { id: 9, coat: 14 }]])), 'Coat')).toBe('Brown');
      // Something bought with Renown and worn in the same move, as the wardrobe's Buy & save sends it.
      const bought = describeOne(
        move([
          ['renown.buy', { item: 'wear-cape' }],
          ['sprite.dress', { id: 9, back: 'wear-cape' }],
        ]),
      );
      expect(bought.rows).toEqual([
        { label: 'Move', value: 'Buy something for sprites to wear with Renown' },
        { label: 'Item', value: 'Cape' },
        { label: 'Move', value: 'Dress a sprite' },
        { label: 'Body', value: 'Cape' },
      ]);
    });

    it('a sprite’s name, which a site wrote, is only ever a row', () => {
      const named = describeOne(move([['sprite.name', { id: 9, name: "Mo'lark" }]]));
      expect(named.title).toBe('Name a sprite');
      expect(value(named, 'Name')).toBe("Mo'lark");
    });

    it('an island’s name, which a site wrote, is only ever a row', () => {
      const named = describeOne(move([['name', { name: "Wren's Rest" }]]));
      expect(named.title).toBe('Name your island');
      expect(value(named, 'Name')).toBe("Wren's Rest");
    });

    it('a crew’s name, which a site wrote, is only ever a row', () => {
      const found = describeOne(move([['crew.found', { name: 'Sky Pirates' }]]));
      expect(found.title).toBe('Found a crew');
      expect(value(found, 'Crew')).toBe('Sky Pirates');
      const join = describeOne(move([['crew.join', { crew: "Wren's Lot" }]]));
      expect(join.title).toBe('Join a crew');
      expect(value(join, 'Crew')).toBe("Wren's Lot");
    });

    it('several actions in one move are each listed, in order', () => {
      const summary = describeOne(
        move([
          ['upgrade', { id: 0 }],
          ['hurry', { id: 0, hourglasses: 2 }],
          ['train', { dock: 12, kind: 'crane', count: 1 }],
        ]),
      );
      expect(summary.title).toBe('Make 3 moves in Pixholm');
      expect(summary.rows).toEqual([
        { label: 'Move', value: 'Upgrade something on your island' },
        { label: 'Move', value: 'Use 2 hourglasses' },
        { label: 'Move', value: 'Train raiders' },
        { label: 'Paper cranes', value: '1' },
      ]);
    });

    it('a move made as another account says so', () => {
      const summary = describeOne(
        move([['found', {}]], { required_posting_auths: ['bobby'] }),
        'alice',
      );
      expect(summary.understood).toBe(true);
      expect(value(summary, 'As')).toBe('@bobby');
    });

    it.each([
      ...[
        {}, { things: [] }, { things: Array(401).fill([1, 2, 3]) },
        { things: [[1, 2]] }, { things: [[1, 2, 3, 1, 0]] }, { things: [[1, 2, 3, 0]] },
        { things: [[1.5, 2, 3]] }, { things: [[-1, 2, 3]] }, { things: [[1, 14, 2]] },
        { things: [[1, 1, 6, 1]] }, { things: [[1, 2, 2, true]] }, { things: [[1, 1.5, 2]] },
        { things: [[1, 2, 3], [1, 2, 4]] }, { things: [[1, 2, 3], [2, 2, 3]] },
        { things: [[1, 2, 3]], more: 1 },
      ].map((params) => ['with malformed placings', move([['arrange', params]])]),
      ...[{ x: 1 }, { y: 2 }, { garden: 1 }, { pot: 0 }, { pot: true }, { kind: 'fern' }]
        .map((extra) => ['with a malformed pot', move([['seed.plant', { kind: 'sunbell', pot: 1, ...extra }]])]),
      ['with a founding look the world would replace', move([['found', { look: 3 }]])],
      ['with a sprite swapping with itself', move([['sprite.swap', { a: 4, b: 4 }]])],
      ['with your own island as the raid target', move([['raid', { target: 'alice', kite: 1 }]])],
      ['with your own island as the help target', move([['help', { target: 'alice', kite: 1 }]])],
      ...['crew.hand', 'crew.invite', 'crew.remove'].map((act) => ['with yourself as a crew mate', move([[act, { account: 'alice' }]])]),
      ['with an unknown cancel topic', move([['cancel', { id: 2, topic: 'alchemy' }]])],
      ['with a malformed hurry topic', move([['hurry', { id: 2, minutes: 1, topic: null }]])],
      ['with unsafe minutes for a study', move([['hurry', { id: 2, topic: 'roots', minutes: Number.MAX_SAFE_INTEGER + 1 }]])],
      ['with no hurry amount for a study', move([['hurry', { id: 2, topic: 'roots' }]])],
      ['with a topic on an upgrade', move([['upgrade', { id: 2, topic: 'roots' }]])],
      ['with an unknown garage in the right slot', move([['look', { slot: 'garage', id: 'garage-moon' }]])],
      ['with an unknown roof in the right slot', move([['look', { slot: 'roofs', id: 'roofs-castle', thing: 2 }]])],
      ['with an unknown banner mark', move([['crew.banner', { colour: 0, mark: 36 }]])],
      ['with an unknown emblem pattern', move([['emblem', { field: 0, pattern: 12, second: 0, mark: 0, ink: 0, coats: 0 }]])],
      ['with an unknown emblem mark', move([['emblem', { field: 0, pattern: 0, second: 0, mark: 48, ink: 0, coats: 0 }]])],
      ['a Beacon lit for hours it can’t burn', move([['beacon.light', { hours: 2 }]])],
      ['a hunt that is both the great beast and the leviathan', move([['hunt', { kite: 1, great: 1, world: 1 }]])],
      ['a spar with a camp', move([['raid', { target: 2, spar: 1, kite: 1 }]])],
      ['a spar some other way', move([['raid', { target: 'bobby', spar: 2, kite: 1 }]])],
      ['with a fractional emblem mark', move([['emblem', { field: 0, pattern: 0, second: 0, mark: 34.5, ink: 0, coats: 0 }]])],
      ['with an unknown scout pick', move([['scout', { target: 1, pick: 'all' }]])],
      ['with an unknown help pick', move([['help', { target: 'bobby', kite: 2, pick: null }]])],
      ['with a sixteenth camp to scout', move([['scout', { target: 15 }]])],
      ['ships to an eighth harbour', move([['keep', { harbour: 7, kite: 4 }]])],
      ['ships to a harbour some other way', move([['keep', { harbour: 2, raid: 2, kite: 4 }]])],
      ['ships to a harbour with nobody aboard', move([['keep', { harbour: 2, kite: 0 }]])],
      ['ships to a harbour without saying which', move([['keep', { kite: 4 }]])],
      ['ships to a harbour with something extra', move([['keep', { harbour: 2, kite: 4, sector: 2 }]])],
      ['a mission nobody knows', move([['mission.start', { mission: 'moon-base', squad: [1] }]])],
      ['a mission with nobody in the squad', move([['mission.start', { mission: 'meadow-camp', squad: [] }]])],
      ['a mission with seven in the squad', move([['mission.start', { mission: 'meadow-camp', squad: [1, 2, 3, 4, 5, 6, 7] }]])],
      ['a mission with a sprite twice', move([['mission.start', { mission: 'meadow-camp', squad: [1, 1] }]])],
      ['a mission with sprite 0', move([['mission.start', { mission: 'meadow-camp', squad: [0, 1] }]])],
      ['a mission with roles for another squad', move([['mission.start', { mission: 'meadow-camp', squad: [1, 2], roles: 'gss' }]])],
      ['a mission with a role nobody knows', move([['mission.start', { mission: 'meadow-camp', squad: [1, 2], roles: 'gx' }]])],
      ['a mission with two guards', move([['mission.start', { mission: 'meadow-camp', squad: [1, 2, 3], roles: 'ggs' }]])],
      ['a mission with two medics', move([['mission.start', { mission: 'meadow-camp', squad: [1, 2, 3], roles: 'mms' }]])],
      ...[
        { roles: 'lll' }, { roles: 'fff' }, { roles: 'ooo' }, { roles: 'nnn' }, { packs: 'v-' },
        { packs: 'vbX' }, { packs: null }, { teams: 'ab' }, { teams: 'abc' }, { teams: 123 },
        { supplies: 'bbb' }, { supplies: 'bphds' }, { supplies: 'x' }, { supplies: [] }, { fifth: 1 },
      ].map((kit) => ['a malformed mission squad', move([['mission.start', { mission: 'high-crags', squad: [1, 2, 3], ...kit }]])]),
      ...[
        ['crew.officer', {}], ['crew.officer', { account: 'alice' }], ['crew.officer', { account: '@bob' }],
        ['crew.officer', { account: 'bob', off: true }], ['crew.officer', { account: 'bob', invite: 1 }],
        ['crew.war', {}], ['crew.war', { crew: '!' }], ['crew.war', { crew: 123 }], ['crew.war', { crew: 'Rooks', off: 1 }],
        ['crew.peace', { off: 0 }], ['crew.peace', { off: '1' }], ['crew.peace', { crew: 'Rooks' }],
        ['crew.fleet', {}], ['crew.fleet', { crane: 0 }], ['crew.fleet', { kite: -1 }],
        ['crew.fleet', { crane: 0.5 }], ['crew.fleet', { crane: '1' }], ['crew.fleet', { crane: 1, pick: 'any' }],
        ['recall', { trip: 0 }], ['crew.fleet', { frigate: 1 }], ['crew.fleet', { kite: 1, trip: 4 }],
        ['crew.fleet', { mender: 11 }], ['crew.fleet', { cloudship: 6 }], ['crew.fleet', { airship: 8 }],
        ['crew.fleet', { cloudship: 5, glider: 15, crane: 1 }], ['keep', { harbour: 0, cloudship: 6 }],
        ['sprite.knack', { id: 0, knack: 'fleet' }], ['sprite.knack', { id: 1, knack: 'toString' }],
        ['sprite.knack', { id: 1, knack: 'swift' }], ['sprite.knack', { id: 1, knack: 'fleet', off: 1 }],
        ['sprite.mend', {}], ['sprite.mend', { id: '1' }], ['sprite.mend', { id: -1 }], ['sprite.mend', { id: 1, minutes: 1 }],
        ['renown.buy', { item: 'kit-weapon-sling' }], ['renown.buy', { item: 'kit-pack-boots' }],
        ['renown.buy', { item: 'supply-mist' }], ['renown.buy', { item: 'supply-dew', count: 4 }],
      ].map((action) => [`bad parameters for ${action[0]}`, move([action])]),
      ['a hand-in for a fourth part', move([['mission.hand', { phase: 3, ticks: 400, orders: '' }]])],
      ['a hand-in with no ticks said', move([['mission.hand', { phase: 0, orders: '' }]])],
      ['a hand-in played backwards', move([['mission.hand', { phase: 0, ticks: -1, orders: '' }]])],
      ...[1201, 1401, 1701].map((ticks, phase) =>
        ['a hand-in longer than this part of any mission', move([['mission.hand', { phase, ticks, orders: '' }]])]),
      ['a hand-in with orders the game never writes', move([['mission.hand', { phase: 0, ticks: 400, orders: 'M1 2' }]])],
      ['a hand-in with too many orders', move([['mission.hand', { phase: 0, ticks: 400, orders: 'a'.repeat(4801) }]])],
      ['a hand-in with a print the game never makes', move([['mission.hand', { phase: 0, ticks: 400, orders: '', print: 'xyz' }]])],
      ['a hand-in ending some other way', move([['mission.hand', { phase: 0, ticks: 400, orders: '', stop: 2 }]])],
      ['a hand-in with something extra', move([['mission.hand', { phase: 0, ticks: 400, orders: '', seed: 'abc' }]])],
      ['with a negative raider count', move([['raid', { target: 1, kite: 2, crane: -1 }]])],
      ['aiming a mender', move([['fight', { trip: 3, aim: [['mender', 0]] }]])],
      ['sending a crane all out', move([['fight', { trip: 3, ace: ['crane'] }]])],
      ['signed with the active key', move([['found', {}]], { required_auths: ['alice'], required_posting_auths: [] })],
      ['signed with both keys', move([['found', {}]], { required_auths: ['alice'] })],
      ['another version', move(null, {}, '{"v":2,"do":[["found",{}]]}')],
      ['no actions', move([])],
      ['more actions than a move takes', move(Array(11).fill(['recall', { trip: 1 }]))],
      ['something else beside the actions', move(null, {}, '{"v":1,"do":[["found",{}]],"also":1}')],
      ['an action nobody knows', move([['burn', {}]])],
      ['an object’s built-in name', move([['constructor', {}]])],
      ['an action with no params', move([['found']])],
      ['an action with params that are a list', move([['found', []]])],
      ['an action with something extra', move([['found', {}, 'more']])],
      ['params with something extra', move([['upgrade', { id: 1, all: true }]])],
      ['building the Beacon', move([['build', { kind: 'beacon', x: 6, y: 6 }]])],
      ['building something the game has no name for', move([['build', { kind: 'toString', x: 1, y: 1 }]])],
      ['building off the island', move([['build', { kind: 'lantern', x: 14, y: 1 }]])],
      ['a tile that is not a whole number', move([['build', { kind: 'lantern', x: 1.5, y: 1 }]])],
      ['no hourglasses', move([['hurry', { id: 1, hourglasses: 0 }]])],
      ['no minutes', move([['hurry', { id: 1, minutes: 0 }]])],
      ['part of a minute', move([['hurry', { id: 1, minutes: 1.5 }]])],
      ['a hurry in hourglasses and minutes', move([['hurry', { id: 1, hourglasses: 1, minutes: 30 }]])],
      ['a hurry in neither', move([['hurry', { id: 1 }]])],
      ['building facing a way nobody knows', move([['build', { kind: 'lantern', x: 1, y: 1, facing: 'up' }]])],
      ['turning to a way nobody knows', move([['turn', { id: 1, facing: 'north' }]])],
      ['an island name the game refuses', move([['name', { name: 'Send 1 PIXA now' }]])],
      ['an island name that is not text', move([['name', { name: 3 }]])],
      ['a look in a slot nobody knows', move([['look', { slot: 'hats', id: 'hat-red' }]])],
      ['a look id the game never writes', move([['look', { slot: 'roofs', id: 'Roofs Red!' }]])],
      ['resting a sprite some other way', move([['sprite.rest', { id: 1, rest: 2 }]])],
      ['a sprite of a kind nobody knows', move([['sprite.kind', { id: 1, kind: 'dragon' }]])],
      ['training too many', move([['train', { dock: 1, kind: 'kite', count: 51 }]])],
      ['training a kind nobody knows', move([['train', { dock: 1, kind: 'dragon', count: 1 }]])],
      ['studying something nobody knows', move([['research', { topic: 'alchemy' }]])],
      ['a raid with nobody in it', move([['raid', { target: 0 }]])],
      ['a raid with nobody of a kind', move([['raid', { target: 0, kite: 0 }]])],
      ['a raid with a kind nobody knows', move([['raid', { target: 0, dragon: 2 }]])],
      ['a raid on a camp that isn’t there', move([['raid', { target: 15, kite: 1 }]])],
      ['a raid on something that isn’t an account', move([['raid', { target: 'Bob Smith', kite: 1 }]])],
      ['a raid from a side nobody knows', move([['raid', { target: 0, kite: 1, from: 'up' }]])],
      ['a raid in a fourth wave', move([['raid', { target: 0, kite: 1, waves: { kite: 4 } }]])],
      ['help for nobody', move([['help', { kite: 1 }]])],
      ['a crew name the game refuses', move([['crew.found', { name: 'Send 1 PIXA\u202e' }]])],
      ['a crew name that is not text', move([['crew.join', { crew: 7 }]])],
      ['leaving a crew with something extra', move([['crew.leave', { crew: 'Sky' }]])],
      ['no glow', move([['crew.give', { glow: 0 }]])],
      ['a banner that isn’t one', move([['crew.banner', { colour: 12, mark: 0 }]])],
      ['a crew name that isn’t one', move([['crew.name', { name: 'x' }]])],
      ['a crew name with something else beside it', move([['crew.name', { name: 'Storm Petrels', colour: 1 }]])],
      ['a floor of the Front there isn’t', move([['front', { floor: 26, kite: 1 }]])],
      ['the Front with nobody going', move([['front', { floor: 3 }]])],
      ['the Front with something else beside it', move([['front', { floor: 3, kite: 1, target: 2 }]])],
      ['something sky shards don’t buy', move([['front.buy', { item: 'garden' }]])],
      ['a hunt with nobody in it', move([['hunt', {}]])],
      ['a hunt with a kind nobody knows', move([['hunt', { dragon: 2 }]])],
      ['a great hunt some other way', move([['hunt', { kite: 1, great: 2 }]])],
      ['a hunt with crews picked some other way', move([['hunt', { kite: 1, pick: 'best' }]])],
      ['a hunt from a side nobody knows', move([['hunt', { kite: 1, from: 'up' }]])],
      ['an order with nothing in it', move([['fight', { trip: 1 }]])],
      ['an order to no fight', move([['fight', { home: 1 }]])],
      ['an order home some other way', move([['fight', { trip: 1, home: 2 }]])],
      ['home and craft in at once', move([['fight', { trip: 1, home: 1, drops: [['kite', 1, 0, 0]] }]])],
      ['the plan and craft in at once', move([['fight', { trip: 1, plan: 1, drops: [['kite', 1, 0, 0]] }]])],
      ['no drops in a list of drops', move([['fight', { trip: 1, drops: [] }]])],
      ['more drops than an order takes', move([['fight', { trip: 1, drops: Array(17).fill(['kite', 1, 0, 0]) }]])],
      ['a drop of nobody', move([['fight', { trip: 1, drops: [['kite', 0, 0, 0]] }]])],
      ['a drop of a kind nobody knows', move([['fight', { trip: 1, drops: [['dragon', 1, 0, 0]] }]])],
      ['a drop far off the field', move([['fight', { trip: 1, drops: [['kite', 1, 1793, 0]] }]])],
      ['a drop with a part missing', move([['fight', { trip: 1, drops: [['kite', 1, 0]] }]])],
      ['a kind told twice what to go for', move([['fight', { trip: 1, aim: [['kite', 1], ['kite', 2]] }]])],
      ['a foe the field has no place for', move([['fight', { trip: 1, aim: [['kite', 256]] }]])],
      ['all out for a kind nobody knows', move([['fight', { trip: 1, ace: ['dragon'] }]])],
      ['an order with something extra', move([['fight', { trip: 1, plan: 1, all: true }]])],
      ['an emblem missing a part', move([['emblem', { field: 2, pattern: 3, second: 9, mark: 19, ink: 9 }]])],
      ['an emblem colour nobody has', move([['emblem', { field: 12, pattern: 3, second: 9, mark: 19, ink: 9, coats: 1 }]])],
      ['a sprite name the game refuses', move([['sprite.name', { id: 1, name: 'Send 1 PIXA now' }]])],
      ['a sprite name that is not text', move([['sprite.name', { id: 1, name: 3 }]])],
      ['building on the sky garden what only stands on the land', move([['build', { kind: 'flower', x: 0, y: 0, garden: 1 }]])],
      ['a builder’s hut on the sky garden', move([['build', { kind: 'hut', x: 0, y: 0, garden: 1 }]])],
      ['building off the sky garden', move([['build', { kind: 'bench', x: 6, y: 0, garden: 1 }]])],
      ['the sky garden asked some other way', move([['build', { kind: 'bench', x: 0, y: 0, garden: true }]])],
      ['the sky garden asked with a 0', move([['build', { kind: 'bench', x: 0, y: 0, garden: 0 }]])],
      ['moving off the sky garden', move([['move', { id: 4, x: 0, y: 6, garden: 1 }]])],
      ['moving to the sky garden some other way', move([['move', { id: 4, x: 0, y: 0, garden: 2 }]])],
      ['a look one thing can’t wear', move([['look', { slot: 'ground', id: 'ground-autumn', thing: 4 }]])],
      ['a look of another slot on one thing', move([['look', { slot: 'roofs', id: 'houses-fox', thing: 4 }]])],
      ['a look of another slot', move([['look', { slot: 'roofs', id: 'flowers-rose' }]])],
      ['plain for the whole island', move([['look', { slot: 'roofs', id: 'plain' }]])],
      ['one thing that is not a number', move([['look', { slot: 'roofs', id: 'roofs-red', thing: 'all' }]])],
      ['a quest for a friend nobody knows', move([['quest', { friend: 'dragon' }]])],
      ['a quest for an object’s built-in name', move([['quest', { friend: 'constructor' }]])],
      ['a quest with no friend named', move([['quest', {}]])],
      ['a cast with something extra', move([['fish', { casts: 5 }]])],
      ['a fourth lost thing', move([['find', { n: 3 }]])],
      ['part of a lost thing', move([['find', { n: 0.5 }]])],
      ['watering your own flowers', move([['water', { account: 'alice' }]])],
      ['watering something that is not an account', move([['water', { account: 'Bob Smith' }]])],
      ['a fourth lucky cloud', move([['cloud', { pick: 3 }]])],
      ['a cloud that is not a number', move([['cloud', { pick: '1' }]])],
      ['a plant nobody knows', move([['seed.plant', { kind: 'nettle', x: 1, y: 1 }]])],
      ['a seed planted off the land', move([['seed.plant', { kind: 'sunbell', x: 14, y: 1 }]])],
      ['a plant picked that is not a number', move([['plant.pick', { id: 'all' }]])],
      ['buying with Renown what is sold for PIXA', move([['renown.buy', { item: 'wear-halo' }]])],
      ['buying with Renown a look sold for PIXA', move([['renown.buy', { item: 'roofs-red' }]])],
      ['buying with Renown a friend’s house', move([['renown.buy', { item: 'houses-fox' }]])],
      ['buying with Renown something nobody sells', move([['renown.buy', { item: 'castle' }]])],
      ['buying with Renown an object’s built-in name', move([['renown.buy', { item: 'toString' }]])],
      ['dressing a sprite in a coat nobody has', move([['sprite.dress', { id: 1, coat: 15 }]])],
      ['dressing a sprite in a coat below none', move([['sprite.dress', { id: 1, coat: -2 }]])],
      ['a bow on a sprite’s face', move([['sprite.dress', { id: 1, face: 'wear-bow' }]])],
      ['wings on a sprite’s head', move([['sprite.dress', { id: 1, head: 'wear-wings' }]])],
      ['something to wear nobody makes', move([['sprite.dress', { id: 1, head: 'wear-tophat' }]])],
      ['something to wear named after a built-in', move([['sprite.dress', { id: 1, back: '__proto__' }]])],
      ['dressing a sprite with nothing to change', move([['sprite.dress', { id: 1 }]])],
      ['dressing no sprite', move([['sprite.dress', { coat: 1 }]])],
      ['json written with spaces', move(null, {}, '{"v": 1, "do": [["found", {}]]}')],
      ['a key written twice', move(null, {}, '{"v":1,"do":[["recall",{"trip":1,"trip":2}]]}')],
      ['a number written another way', move(null, {}, '{"v":1,"do":[["recall",{"trip":1e2}]]}')],
      ['json that does not parse', move(null, {}, '{"v":1,')],
    ])('a move %s is not understood', (_, operation) => {
      expectNotUnderstood(describeOne(operation));
      expect(understandsAll([operation], 'alice')).toBe(false);
    });
  });

  describe('Pixtopia world map pins', () => {
    const operation = (body: unknown, auths = {}, json = JSON.stringify(body)) => [
      'custom_json', { id: 'pixtopia.place', required_auths: [], required_posting_auths: ['alice'], json, ...auths },
    ];
    const uk = { name: 'United Kingdom', country: 'GB' };
    const pin = { posts: ['one'], place: uk };
    const posts = (count: number, group = 0) => Array.from({ length: count }, (_, i) => `p-${group}-${i}`);

    it.each([
      [uk, 'Country · United Kingdom, GB'],
      [{ ...uk, name: 'London', region: 'England', geonames: 2643743, lat: 51.51, lng: -0.13 }, 'Town · London, England, GB · 2643743 · 51.51, -0.13'],
      [{ ...uk, name: 'Stonehenge', wikidata: 'Q39671' }, 'Landmark · Stonehenge, GB · Q39671'],
      [{ ...uk, name: 'Garden', osm: 'W123', town: 'London', geonames: 2643743 }, 'Landmark · Garden, London, GB · W123'],
      [{ ...uk, name: 'London', google: 'ChIJGx_CMT8FdkgRyy3DMu6yl6w' }, 'Google Maps place · London, GB · ChIJGx_CMT8FdkgRyy3DMu6yl6w'],
      [null, 'Remove from the map'],
    ])('describes each kind of pin', (place, where) => {
      const summary = describeOne(operation({ posts: ['one'], place }));
      expect(summary.title).toBe('Update your pieces on the world map');
      expect(summary.rows).toEqual([{ label: '1 piece', value: where }]);
    });

    it('keeps counts with their places and site-written names in rows', () => {
      const summary = describeOne(operation({ pins: [
        { posts: ['one', 'two'], place: { name: 'Send\u202e PIXA', country: 'VE' } },
        { posts: ['three'], place: null },
      ] }));
      expect(summary.title).toBe('Update your pieces on the world map');
      expect(summary.rows).toEqual([
        { label: '2 pieces', value: 'Country · Send PIXA, VE' },
        { label: '1 piece', value: 'Remove from the map' },
      ]);
    });

    it('reads forty pins, forty pieces per pin and two hundred pieces total', () => {
      const batch = (groups: number, count: number) => operation({ pins: Array.from({ length: groups },
        (_, i) => ({ posts: posts(count, i), place: null })) });
      expect(understandsAll([batch(40, 5), batch(5, 40)], 'alice')).toBe(true);
      expectNotUnderstood(describeOne(batch(41, 1)));
      expectNotUnderstood(describeOne(batch(5, 41)));
      expectNotUnderstood(describeOne(batch(6, 34)));
    });

    it.each([
      {}, { pins: [] }, { pins: [pin], ...pin }, { pins: [pin, pin] }, { ...pin, extra: true },
      { ...pin, posts: [] }, { ...pin, posts: ['one', 'one'] }, { ...pin, posts: ['Two'] },
      { ...pin, posts: ['p'.repeat(256)] }, { posts: ['one'] }, { ...pin, place: [] },
      ...[
        { country: 'gb' }, { name: '' }, { name: ' trimmed' }, { name: 'a'.repeat(81) }, { name: 'a\nb' },
        { mystery: 2 }, { town: 'London' }, { region: null }, { town: null, wikidata: 'Q2' },
        { geonames: 0 }, { geonames: 1e10 }, { geonames: 1.5 }, { geonames: '123' },
        { lat: 1 }, { lng: 1 }, { lat: 1.001, lng: 2 }, { lat: 91, lng: 2 }, { lat: 0, lng: -181 },
        { wikidata: 'Q0' }, { osm: 'R012' }, { google: 'short' }, { wikidata: 'Q1', osm: 'N1' },
        { wikidata: 'Q1', region: 'England' }, { osm: 'N1', google: 'ChI01234567' },
      ].map((extra) => ({ ...pin, place: { ...uk, ...extra } })),
      { posts: Array.from({ length: 40 }, (_, i) => 'a'.repeat(190) + i), place: null },
    ])('refuses a malformed pin or batch %#', (payload) => {
      expectNotUnderstood(describeOne(operation(payload)));
    });

    it('requires canonical JSON and the author’s posting key', () => {
      expectNotUnderstood(describeOne(operation(pin, { extra: true })));
      expectNotUnderstood(describeOne(operation(pin, {}, '{"posts":["one"],"place":null,"place":null}')));
      expectNotUnderstood(describeOne(operation(pin, { required_auths: ['alice'], required_posting_auths: [] })));
      expectNotUnderstood(describeOne(operation(pin, { required_posting_auths: ['alice', 'bob'] })));
    });
  });

  // As Pixtopia's `buildCrewCall` sends it (`src/lib/pixholm/crew-call.ts`): a crew-mate calling the rest.
  describe('Pixholm crew calls', () => {
    const call = (json: string, changes: Record<string, unknown> = {}) => [
      'custom_json',
      { required_auths: [], required_posting_auths: ['alice'], id: 'pixtopia.crew', json, ...changes },
    ];

    it.each([
      ['["call",{"to":"help"}]', 'Call your crew for help'],
      ['["call",{"to":"hunt"}]', 'Call your crew to the great hunt'],
    ])('%s', (json, title) => {
      const summary = describeOne(call(json));
      expect(summary.understood).toBe(true);
      expect(summary.title).toBe(title);
      expect(value(summary, 'Game')).toBe('Pixholm');
      expect(understandsAll([call(json)], 'alice')).toBe(true);
    });

    it.each([
      ['a call nobody knows', call('["call",{"to":"party"}]')],
      ['something else beside the call', call('["call",{"to":"help","also":1}]')],
      ['not a call', call('["raid",{"to":"help"}]')],
      ['written with spaces', call('["call", {"to": "help"}]')],
      ['signed with the active key', call('["call",{"to":"help"}]', { required_auths: ['alice'], required_posting_auths: [] })],
    ])('%s is not understood', (_, operation) => {
      expectNotUnderstood(describeOne(operation));
      expect(understandsAll([operation], 'alice')).toBe(false);
    });
  });

  // As Pixtopia sends a match day (`fieldMoves` in `src/lib/pixfield/career/field-move.ts`, sent by `keep.ts`). The fixture
  // is real: careers played with the game's own code, every kind of order and change made in them.
  describe('Pixfield match days', () => {
    const days: string[] = JSON.parse(readFileSync('src/__tests__/dialog/pixfield-match-days.fixture.json', 'utf8'));
    const operation = (body: unknown, auths = {}, json = JSON.stringify(body)) => [
      'custom_json', { id: 'pixtopia.field', required_auths: [], required_posting_auths: ['alice'], json, ...auths },
    ];
    const day = (a: unknown[], more: Record<string, unknown> = {}) => ({ v: 1, c: '0123456789ab', i: 4, a, ...more });
    const plan = { mentality: 1, passing: 0, tempo: -2, width: 2, press: 0, line: -1 };
    const slot = (position: string, role: string) => ({ position, role, with: { up: 0.5, across: 0.5 }, without: { up: 0.3, across: 0.5 } });
    const tactic = {
      withShape: '4-4-2',
      withoutShape: '4-4-1-1',
      slots: [
        slot('GK', 'keeper'), slot('RB', 'full-back'), slot('CB', 'stopper'), slot('CB', 'cover'), slot('LB', 'wing-back'),
        slot('RM', 'winger'), slot('CM', 'box-to-box'), slot('CM', 'playmaker'), slot('LM', 'wide-midfielder'),
        slot('ST', 'poacher'), slot('ST', 'target'),
      ],
      plan,
      captain: 'bobby',
    };
    const fixture = '33-first-pixby-town-atletico-monteverde';
    const order = (o: Record<string, unknown>) => ['o', o];
    const every = [
      order({ kind: 'tactic', tactic }),
      order({ kind: 'pick', eleven: ['bobby', null, 'carol', 'dave', 'erin', 'frank', 'grace', 'heidi', 'ivan', 'judy', 'mallory'], bench: ['oscar'] }),
      order({ kind: 'auto-pick' }),
      order({ kind: 'training', focus: 'balanced', load: 'hard' }),
      order({ kind: 'focus', player: 'bobby', focus: null }),
      order({ kind: 'number', player: 'bobby', number: 99 }),
      order({ kind: 'shortlist', player: 'carol', on: true }),
      order({ kind: 'bid', player: 'carol', fee: 0 }),
      order({ kind: 'bid', player: 'dave', fee: 1250000 }),
      order({ kind: 'raise', deal: '12-3', fee: 1300000 }),
      order({ kind: 'terms', deal: '12-3', wage: 4000, years: 5, status: 'star' }),
      order({ kind: 'withdraw', deal: '12-4' }),
      order({ kind: 'answer', deal: '13-0', say: 'counter', fee: 900000 }),
      order({ kind: 'answer', deal: '13-1', say: 'accept' }),
      order({ kind: 'renew', player: 'bobby', wage: 3000, years: 1, status: 'prospect' }),
      order({ kind: 'list', player: 'erin', on: false }),
      order({ kind: 'release', player: 'erin' }),
      order({ kind: 'promise', player: 'frank', say: 'yes' }),
      order({ kind: 'intake', sign: ['young.one', 'young-two'] }),
      order({ kind: 'build', what: 'analysis' }),
      order({ kind: 'way', way: 'end' }),
      order({ kind: 'way', way: 'dossier' }),
      order({ kind: 'job', what: 'ground', job: 't9' }),
      order({ kind: 'answer-event', event: '41.lights', say: 'b' }),
      order({ kind: 'treat', player: 'grace' }),
      order({ kind: 'drill', player: 'bobby', drill: 'shooting', presses: [[1284, 600, 330], null, [0, -1200, 1200], [6000, 0, 0]] }),
      order({ kind: 'drill', player: 'carol', drill: 'dribbling', presses: Array.from({ length: 8 }, () => null) }),
      order({ kind: 'word', player: 'frank', say: 'reassure' }),
      order({ kind: 'rest', player: 'grace' }),
      order({ kind: 'look', look: { mow: 'diamonds', seats: 7, flags: 'none', stand: 'The Kop’s End' } }),
      order({ kind: 'read', message: '12.0' }),
      order({ kind: 'take-job', club: 'atletico-monteverde' }),
      ['g'], ['v', 2], ['v', 4], ['g'],
      ['q', '6-cup-frostvik-rookhold'],
      ['m', fixture, [
        [120, { kind: 'plan', plan }],
        [300, { kind: 'tactic', tactic }],
        [400, { kind: 'swap', a: 'bobby', b: 'carol' }],
        [2700, { kind: 'talk', tone: 'fire' }],
        [3100, { kind: 'sub', on: 'oscar', off: 'judy' }],
      ], 4200],
      ['m', fixture, []],
    ];

    it('reads every match day the game sent, and says what was done', () => {
      expect(days.length).toBeGreaterThan(3);
      for (const json of days) {
        const summary = describeOne(operation(null, {}, json));
        expect(summary.understood).toBe(true);
        expect(summary.title).toMatch(/^Record a match day in Pixfield/);
        expect(value(summary, 'Game')).toBe('Pixfield');
        expect(value(summary, 'Career')).toMatch(/^[0-9a-f]{12}$/);
      }
      const first = describeOne(operation(null, {}, days[0]));
      expect(value(first, 'Begins at')).toBe('Pixtopia City');
    });

    it('counts each kind of thing a manager did', () => {
      const summary = describeOne(operation(day(every)));
      expect(summary.understood).toBe(true);
      expect(summary.title).toBe('Record a match day in Pixfield');
      expect(summary.rows).toEqual([
        { label: 'Game', value: 'Pixfield' },
        { label: 'Career', value: '0123456789ab' },
        { label: 'Continue pressed', value: '2' },
        { label: 'Matches watched', value: '2' },
        { label: 'Changes during matches', value: '5' },
        { label: 'Matches played for the result', value: '1' },
        { label: 'Matches', value: 'Played by the newest rules from here' },
        { label: 'Tactics set', value: '1' },
        { label: 'Team picked', value: '1' },
        { label: 'Best team picked for you', value: '1' },
        { label: 'Training set', value: '1' },
        { label: "Players' training focus", value: '1' },
        { label: 'Shirt numbers', value: '1' },
        { label: 'Shortlist changes', value: '1' },
        { label: 'Bids', value: '2' },
        { label: 'Bids raised', value: '1' },
        { label: 'Contracts offered', value: '1' },
        { label: 'Bids withdrawn', value: '1' },
        { label: 'Offers answered', value: '2' },
        { label: 'Contracts renewed', value: '1' },
        { label: 'Transfer list changes', value: '1' },
        { label: 'Players released', value: '1' },
        { label: 'Players answered', value: '1' },
        { label: 'Youth intakes answered', value: '1' },
        { label: 'Buildings started', value: '1' },
        { label: 'Buildings given a way to go', value: '2' },
        { label: 'Weekly work set', value: '1' },
        { label: 'Things answered at the club', value: '1' },
        { label: 'Express treatments', value: '1' },
        { label: 'Training sessions', value: '2' },
        { label: 'Words with players', value: '1' },
        { label: 'Visits to the physio', value: '1' },
        { label: "Ground's look changed", value: '1' },
        { label: 'Messages read', value: '1' },
        { label: 'Job taken', value: 'Atlético Monteverde' },
      ]);
    });

    it('says how a career began, where one kept before starts, and which part of a long day this is', () => {
      const begun = describeOne(operation(day([['g']], {
        i: 0, b: { club: 'frostvik', manager: 'alice', seed: 9001, begun: 1797300009001, register: '7133aec763864744' },
      })));
      expect(value(begun, 'Begins at')).toBe('Frostvik');
      const carried = describeOne(operation(day([['g']], { i: 0, s: 'a6e58ddc7a3de36b' })));
      expect(value(carried, 'Carries on')).toBe('A career you began earlier');
      const part = describeOne(operation(day([['g']], { p: 1, of: 3 })));
      expect(part.title).toBe('Record a match day in Pixfield, part 2 of 3');
      const last = describeOne(operation(day([['g']], { p: 2, of: 3, h: 'a6e58ddc7a3de36b' })));
      expect(last.title).toBe('Record a match day in Pixfield, part 3 of 3');
      expect(understandsAll([operation(day([['g']], { p: 0, of: 2 })), operation(day([['g']], { p: 1, of: 2, i: 5 }))], 'alice')).toBe(true);
    });

    const begin = { club: 'frostvik', manager: 'alice', seed: 1, begun: 2, register: '7133aec763864744' };
    const withOrder = (o: Record<string, unknown>) => day([order(o)]);
    const slots = (change: (all: ReturnType<typeof slot>[]) => unknown[]) => withOrder({ kind: 'tactic', tactic: { ...tactic, slots: change(tactic.slots) } });
    it.each([
      ['no actions', day([])],
      ['another version', { ...day([['g']]), v: 2 }],
      ['a career name of another length', day([['g']], { c: '0123456789a' })],
      ['a fingerprint in capitals', day([['g']], { h: 'A6E58DDC7A3DE36B' })],
      ['something extra', day([['g']], { x: 1 })],
      ['a beginning part way through', day([['g']], { b: begin })],
      ['someone else’s career', day([['g']], { i: 0, b: { ...begin, manager: 'bobby' } })],
      ['a career begun signed out', day([['g']], { i: 0, b: { ...begin, manager: '' } })],
      ['a club that isn’t in the game', day([['g']], { i: 0, b: { ...begin, club: 'mystery-fc' } })],
      ['both a beginning and a carried career', day([['g']], { i: 0, b: begin, s: 'a6e58ddc7a3de36b' })],
      ['a part with no count', day([['g']], { p: 0 })],
      ['a part past the count', day([['g']], { p: 2, of: 2 })],
      ['six parts', day([['g']], { p: 0, of: 6 })],
      ['Continue with something in it', day([['g', 1]])],
      ['an act nobody knows', day([['x']])],
      ['a match at a club that isn’t in the game', day([['q', '6-cup-frostvik-mystery-fc']])],
      ['a match in a competition that isn’t', day([['q', '6-super-frostvik-rookhold']])],
      ['a change at a negative tick', day([['m', fixture, [[-1, { kind: 'talk', tone: 'fire' }]]]])],
      ['a change nobody knows', day([['m', fixture, [[1, { kind: 'dance' }]]]])],
      ['a change with something extra', day([['m', fixture, [[1, { kind: 'talk', tone: 'fire', loud: true }]]]])],
      ['a tone nobody knows', day([['m', fixture, [[1, { kind: 'talk', tone: 'sing' }]]]])],
      ['a player brought on for himself', day([['m', fixture, [[1, { kind: 'sub', on: 'bobby', off: 'bobby' }]]]])],
      ['a change with no tick', day([['m', fixture, [[{ kind: 'talk', tone: 'fire' }]]]])],
      ['an order nobody knows', withOrder({ kind: 'sell-the-ground' })],
      ['an order with something extra', withOrder({ kind: 'auto-pick', also: 1 })],
      ['a player who isn’t an account', withOrder({ kind: 'release', player: 'Bobby' })],
      ['a shirt number of 100', withOrder({ kind: 'number', player: 'bobby', number: 100 })],
      ['a fee that isn’t whole', withOrder({ kind: 'bid', player: 'bobby', fee: 1.5 })],
      ['a contract for six years', withOrder({ kind: 'terms', deal: '1-2', wage: 10, years: 6, status: 'star' })],
      ['a contract for nothing', withOrder({ kind: 'renew', player: 'bobby', wage: 0, years: 2, status: 'star' })],
      ['a status nobody knows', withOrder({ kind: 'renew', player: 'bobby', wage: 10, years: 2, status: 'legend' })],
      ['an acceptance with a fee', withOrder({ kind: 'answer', deal: '1-2', say: 'accept', fee: 10 })],
      ['a counter with no fee', withOrder({ kind: 'answer', deal: '1-2', say: 'counter' })],
      ['a deal named some other way', withOrder({ kind: 'withdraw', deal: 'deal-1' })],
      ['a message named some other way', withOrder({ kind: 'read', message: '12-0' })],
      ['a building nobody knows', withOrder({ kind: 'build', what: 'casino' })],
      ['a training load nobody knows', withOrder({ kind: 'training', focus: 'passing', load: 'brutal' })],
      ['a team of ten', withOrder({ kind: 'pick', eleven: ['bobby'], bench: [] })],
      ['a player picked twice', withOrder({ kind: 'pick', eleven: Array.from({ length: 11 }, (_, i) => (i ? null : 'bobby')), bench: ['bobby'] })],
      ['a bench of eight', withOrder({ kind: 'pick', eleven: Array(11).fill(null), bench: ['a1b', 'a2b', 'a3b', 'a4b', 'a5b', 'a6b', 'a7b', 'a8b'] })],
      ['a youngster signed twice', withOrder({ kind: 'intake', sign: ['bobby', 'bobby'] })],
      ['a ground with nothing changed', withOrder({ kind: 'look', look: {} })],
      ['seats nobody has', withOrder({ kind: 'look', look: { seats: 8 } })],
      ['a stand name the game would tidy', withOrder({ kind: 'look', look: { stand: 'The  End' } })],
      ['a stand name with a sign in it', withOrder({ kind: 'look', look: { stand: 'Send <b>PIXA</b>' } })],
      ['a stand name too long', withOrder({ kind: 'look', look: { stand: 'The Very Long Stand Name' } })],
      ['a job at a club that isn’t in the game', withOrder({ kind: 'take-job', club: 'mystery-fc' })],
      ['a shape nobody knows', withOrder({ kind: 'tactic', tactic: { ...tactic, withShape: '1-1-8' } })],
      ['a plan dial past 2', withOrder({ kind: 'tactic', tactic: { ...tactic, plan: { ...plan, press: 3 } } })],
      ['ten in a tactic', slots((all) => all.slice(1))],
      ['a keeper out of goal', slots((all) => [all[1], all[0], ...all.slice(2)])],
      ['a role where it can’t be played', slots((all) => all.map((s, i) => (i === 9 ? { ...s, role: 'stopper' } : s)))],
      ['a place off the pitch', slots((all) => all.map((s, i) => (i === 9 ? { ...s, with: { up: 1.2, across: 0.5 } } : s)))],
      ['a captain who isn’t an account', withOrder({ kind: 'tactic', tactic: { ...tactic, captain: 'Bobby' } })],
    ])('%s is not understood', (_, body) => {
      const summary = describeOne(operation(body));
      expectNotUnderstood(summary);
      expect(understandsAll([operation(body)], 'alice')).toBe(false);
    });

    it('reads a club dressed in a career of its own, or given its own colours back', () => {
      const kit = { shirt: 0, second: 23, pattern: 'chevron', shorts: 4, socks: 5 };
      const dressed = { home: kit, away: kit, keeper: 2, crest: null };
      const summary = describeOne(operation(day([order({ kind: 'dress', dress: dressed }), order({ kind: 'dress', dress: null })])));
      expect(summary.understood).toBe(true);
      expect(value(summary, 'Club colours changed')).toBe('2');
      expectNotUnderstood(describeOne(operation(day([order({ kind: 'dress', dress: { ...dressed, keeper: -1 } })]))));
    });

    it('requires canonical JSON within one app message, and the manager’s posting key', () => {
      const ok = day([['g']]);
      expect(understandsAll([operation(ok)], 'alice')).toBe(true);
      expectNotUnderstood(describeOne(operation(ok, {}, JSON.stringify(ok, null, 1))));
      expectNotUnderstood(describeOne(operation(ok, {}, '{"v":1,"v":1,"c":"0123456789ab","i":4,"a":[["g"]]}')));
      expectNotUnderstood(describeOne(operation(day(Array.from({ length: 2000 }, () => ['g'])))));
      expectNotUnderstood(describeOne(operation(ok, { required_auths: ['alice'], required_posting_auths: [] })));
      expectNotUnderstood(describeOne(operation(ok, { required_posting_auths: ['alice', 'bobby'] })));
      expectNotUnderstood(describeOne(operation(ok, { extra: true })));
    });
  });

  // As Pixtopia sends a move in a shared league (`move` in `src/components/pixfield/screens/shared-league.tsx`, the store's
  // `leagueOrder`, the friendly and shop screens), one message a move. The fixture is real: a league played with the game's own
  // code (`newLeague`, `applyMove`), every kind of move and order in it, each one the game's own reader takes.
  describe('Pixdraft and Pixfray', () => {
    const operation = (id: string, body: unknown, auths = {}, json = JSON.stringify(body)) => [
      'custom_json', { id, required_auths: [], required_posting_auths: ['alice'], json, ...auths },
    ];
    const g = 'e45d9559af9e3e1ae3d8618e3ff72de1';
    const run = { v: 1, a: 'run', id: 'k3v9q0z1x8ab', k: 'ladder', h: 'mallow#10', r: [10, 2, 13], g };
    const match = { v: 1, a: 'match', id: 'k3v9q0z1x8ab', k: 'ladder', h: 'pyra', r: [1, 415, 7, 3, 5, 2], g };
    const matchRows = (result: string) => [
      ['Game', 'Pixfray'], ['Hero', 'Pyra'], ['Result', result], ['Time', '6:55'], ['Knockouts', '7'], ['Times knocked out', '3'], ['Helps', '5'], ['Towers', '2'],
    ];

    it.each([
      ['a ranked run', 'pixtopia.draft', run, 'Save a ranked run', [
        ['Game', 'Pixdraft'], ['Led by', 'Mallow #10'], ['Rounds won', '10'], ['Hearts left', '2'], ['Rounds played', '13'],
      ]],
      ["the day's run", 'pixtopia.draft', { ...run, k: 'day', h: 'nona', r: [0, 0, 5] }, "Save today's run", [
        ['Game', 'Pixdraft'], ['Led by', 'Nona'], ['Rounds won', '0'], ['Hearts left', '0'], ['Rounds played', '5'],
      ]],
      ['a run of the bigger game', 'pixtopia.draft', { ...run, r: [20, 10, 40] }, 'Save a ranked run', [
        ['Game', 'Pixdraft'], ['Led by', 'Mallow #10'], ['Rounds won', '20'], ['Hearts left', '10'], ['Rounds played', '40'],
      ]],
      ['a match', 'pixtopia.fray', match, 'Save a match', matchRows('Won')],
      ["the day's match", 'pixtopia.fray', { ...match, k: 'day' }, "Save today's match", matchRows('Won')],
      ['a match with friends', 'pixtopia.fray', { ...match, k: 'friends', r: [0, 415, 7, 3, 5, 2] }, 'Save a match with friends', matchRows('Not won')],
    ])('says %s in words', (_, id, body, title, rows) => {
      const summary = describeOne(operation(id, body));
      expect(summary.understood).toBe(true);
      expect(summary.actor).toBe('alice');
      expect(summary.title).toBe(title);
      expect(summary.rows).toEqual((rows as string[][]).map(([label, v]) => ({ label, value: v })));
    });

    it('reads a hero newer than the wallet, shown as the message writes them', () => {
      expect(value(describeOne(operation('pixtopia.draft', { ...run, h: 'rumi#3' })), 'Led by')).toBe('rumi #3');
    });

    it.each([
      ['another version', 'pixtopia.draft', { ...run, v: 2 }],
      ['another act', 'pixtopia.draft', { ...run, a: 'match' }],
      ['something extra', 'pixtopia.draft', { ...run, to: 'mallory' }],
      ['another kind of run', 'pixtopia.draft', { ...run, k: 'constructor' }],
      ['a run that isn’t one', 'pixtopia.draft', { ...run, id: 'K3V9' }],
      ['a hero that isn’t letters', 'pixtopia.draft', { ...run, h: 'send @mallory' }],
      ['a card numbered 0', 'pixtopia.draft', { ...run, h: 'mallow#0' }],
      ['twenty-one rounds won', 'pixtopia.draft', { ...run, r: [21, 2, 25] }],
      ['eleven hearts', 'pixtopia.draft', { ...run, r: [10, 11, 13] }],
      ['forty-one rounds', 'pixtopia.draft', { ...run, r: [20, 2, 41] }],
      ['no rounds at all', 'pixtopia.draft', { ...run, r: [0, 0, 0] }],
      ['a hash that isn’t one', 'pixtopia.draft', { ...run, g: 'E45D' }],
      ['another kind of match', 'pixtopia.fray', { ...match, k: 'duel' }],
      ['half a win', 'pixtopia.fray', { ...match, r: [0.5, 415, 7, 3, 5, 2] }],
      ['a match past its ten minutes', 'pixtopia.fray', { ...match, r: [1, 601, 7, 3, 5, 2] }],
      ['a figure missing', 'pixtopia.fray', { ...match, r: [1, 415, 7, 3, 5] }],
      ['fewer than no knockouts', 'pixtopia.fray', { ...match, r: [1, 415, -7, 3, 5, 2] }],
    ])('doesn’t read %s', (_, id, body) => {
      expect(describeOne(operation(id, body)).understood).toBe(false);
    });

    it('reads them only from the posting key, written as the games write them', () => {
      for (const [id, body] of [['pixtopia.draft', run], ['pixtopia.fray', match]] as const) {
        expect(describeOne(operation(id, body, { required_auths: ['alice'], required_posting_auths: [] })).understood).toBe(false);
        expect(describeOne(operation(id, body, { required_posting_auths: ['alice', 'bob'] })).understood).toBe(false);
        expect(describeOne(operation(id, body, {}, ` ${JSON.stringify(body)}`)).understood).toBe(false);
        expect(describeOne(operation(id, [body])).understood).toBe(false);
      }
    });
  });

  describe('PixAce, PixKart and Pixfield fantasy', () => {
    const operation = (id: string, body: unknown, auths = {}, json = JSON.stringify(body)) => [
      'custom_json', { id, required_auths: [], required_posting_auths: ['alice'], json, ...auths },
    ];
    // A block's ID begins with its number: 3174880 is 003071e0.
    const b = [3174880, '003071e090d3bef8'];
    const g = 'e45d9559af9e3e1ae3d8618e3ff72de1';
    const fly = { v: 1, a: 'fly', s: 'mallow#10', l: 'blossom', w: 'gale', k: '115151412222', b, r: [10230125, 3, 3232], g };
    const life = { v: 1, a: 'life', s: 'sprout', b, r: [88230125, 9, 12000], g };
    const yard = { v: 1, a: 'yard', s: 'mallow#10', o: '1000000000001000110002222', k: '115151412222', d: 'rose.blush.cream.plain.gloss.gold.rose.petals' };
    const run = { v: 1, a: 'run', k: 'trial', t: 'petal', p: 'storm', c: 'zeph#7', m: '01230110', b, r: [83450, 1, 27004], i: 'AAECAwQF_-9' };
    const { i, ...unpressed } = run;
    const live = { ...unpressed, k: 'live', r: [183450, 3, 0], g };
    const work = { v: 1, a: 'work', c: '', o: '012301', m: '01230110', d: ['rose', 'none', 'classic'] };
    const five = { v: 1, l: 2, d: 1234, p: ['bobby', 'carol', 'dave.x', 'erin-9', 'frank'], c: 4 };

    it.each([
      ['a flight', 'pixtopia.ace', fly, 'Save a flight', [
        ['Game', 'PixAce'], ['Ship', 'Mallow #10'], ['World', 'Blossom Reach'], ['Wind', 'Gale'], ['Score', '10,230,125'], ['Stars', '3 of 3'], ['Bolts won', '3,232'],
      ]],
      ['a flight with a recruit', 'pixtopia.ace', { ...fly, s: 'nettle', w: 'breeze', r: [0, 0, 0] }, 'Save a flight', [
        ['Game', 'PixAce'], ['Ship', 'Nettle'], ['World', 'Blossom Reach'], ['Wind', 'Breeze'], ['Score', '0'], ['Stars', '0 of 3'], ['Bolts won', '0'],
      ]],
      ['One Life', 'pixtopia.ace', life, 'Save a One Life run', [
        ['Game', 'PixAce'], ['Ship', 'Sprout'], ['Score', '88,230,125'], ['Worlds cleared', '9 of 9'], ['Bolts won', '12,000'],
      ]],
      ['the hangar', 'pixtopia.ace', yard, "Save a ship's parts and paint", [['Game', 'PixAce'], ['Ship', 'Mallow #10']]],
      ['a hull number', 'pixtopia.ace', { ...yard, d: `${yard.d}.A7` }, "Save a ship's parts and paint", [['Game', 'PixAce'], ['Ship', 'Mallow #10']]],
      ['a time trial', 'pixtopia.kart', run, 'Save a time trial', [
        ['Game', 'PixKart'], ['Kart', 'Zeph #7'], ['Track', 'Petal Run'], ['Speed', 'Storm'], ['Time', '1:23.450'], ['Finished', '1'], ['Best lap', '0:27.004'],
      ]],
      ['a race', 'pixtopia.kart', { ...run, k: 'race', c: '' }, 'Save a race', [
        ['Game', 'PixKart'], ['Kart', 'Loaner kart'], ['Track', 'Petal Run'], ['Speed', 'Storm'], ['Time', '1:23.450'], ['Finished', '1'], ['Best lap', '0:27.004'],
      ]],
      ['a boss', 'pixtopia.kart', { ...run, k: 'boss', r: [83450, 2, 27004] }, 'Save a race against a boss', [
        ['Game', 'PixKart'], ['Kart', 'Zeph #7'], ['Track', 'Petal Run'], ['Speed', 'Storm'], ['Time', '1:23.450'], ['Finished', '2'], ['Best lap', '0:27.004'],
      ]],
      ['a cup race', 'pixtopia.kart', { ...run, k: 'cup', n: 1 }, 'Save a cup race', [
        ['Game', 'PixKart'], ['Kart', 'Zeph #7'], ['Track', 'Petal Run'], ['Speed', 'Storm'], ['Race', '2 of 4'], ['Time', '1:23.450'], ['Finished', '1'], ['Best lap', '0:27.004'],
      ]],
      ['a battle', 'pixtopia.kart', { ...run, k: 'battle', t: 'ringfall', r: [180000, 2, 14] }, 'Save a battle', [
        ['Game', 'PixKart'], ['Kart', 'Zeph #7'], ['Arena', 'Ringfall'], ['Speed', 'Storm'], ['Time', '3:00.000'], ['Finished', '2'], ['Points', '14'],
      ]],
      ['a live race with no whole lap', 'pixtopia.kart', live, 'Save a live race', [
        ['Game', 'PixKart'], ['Kart', 'Zeph #7'], ['Track', 'Petal Run'], ['Speed', 'Storm'], ['Time', '3:03.450'], ['Finished', '3'],
      ]],
      ['the workshop', 'pixtopia.kart', work, "Save a kart's parts and paint", [['Game', 'PixKart'], ['Kart', 'Loaner kart']]],
      ['a fantasy five', 'pixtopia.fantasy', five, 'Pick your fantasy five', [
        ['Game', 'Pixfield'], ['League', '2'], ['When', 'Day 1,234'], ['Keeper', '@bobby'], ['Defender', '@carol'], ['Midfielder', '@dave.x'],
        ['Forward', '@erin-9'], ['Anybody', '@frank'], ['Captain', '@frank'],
      ]],
    ])('says %s in words', (_, id, body, title, rows) => {
      const summary = describeOne(operation(id, body));
      expect(summary.understood).toBe(true);
      expect(summary.actor).toBe('alice');
      expect(summary.title).toBe(title);
      expect(summary.rows).toEqual((rows as string[][]).map(([label, v]) => ({ label, value: v })));
    });

    it('reads a world, a track, a hero and rules newer than the wallet, shown as the message writes them', () => {
      const flown = describeOne(operation('pixtopia.ace', { ...fly, v: 2, s: 'rumi#3', l: 'moonpool' }));
      expect([value(flown, 'Ship'), value(flown, 'World')]).toEqual(['rumi #3', 'moonpool']);
      const raced = describeOne(operation('pixtopia.kart', { ...run, v: 3, t: 'constructor' }));
      expect(raced.understood).toBe(true);
      expect(value(raced, 'Track')).toBe('constructor');
    });

    it.each([
      ['rules 0', 'pixtopia.ace', { ...fly, v: 0 }],
      ['rules that aren’t a number', 'pixtopia.ace', { ...fly, v: '1' }],
      ['a kind nobody knows', 'pixtopia.ace', { ...fly, a: 'sell' }],
      ['something extra on a flight', 'pixtopia.ace', { ...fly, to: 'mallory' }],
      ['a payment, which only Shape writes', 'pixtopia.ace', { a: 'paid', s: 'mallow#10', part: 'engine', mark: 2, paid: 25000, price: 25000 }],
      ['a world that isn’t letters', 'pixtopia.ace', { ...fly, l: 'send @mallory' }],
      ['a hero that isn’t letters', 'pixtopia.ace', { ...fly, s: 'Mallow#10' }],
      ['a card numbered 0', 'pixtopia.ace', { ...fly, s: 'mallow#0' }],
      ['a recruit nobody has', 'pixtopia.ace', { ...fly, s: 'mallory' }],
      ['another wind', 'pixtopia.ace', { ...fly, w: 'toString' }],
      ['four stars', 'pixtopia.ace', { ...fly, r: [1, 4, 1] }],
      ['ten worlds', 'pixtopia.ace', { ...life, r: [1, 10, 1] }],
      ['a score below nothing', 'pixtopia.ace', { ...fly, r: [-1, 0, 0] }],
      ['a block that isn’t its ID’s', 'pixtopia.ace', { ...fly, b: [3174881, b[1]] }],
      ['a log that isn’t one', 'pixtopia.ace', { ...fly, g: 'E45D' }],
      ['a kit that isn’t one', 'pixtopia.ace', { ...yard, k: '1' }],
      ['paint that isn’t', 'pixtopia.ace', { ...yard, d: 'rose' }],
      ['too much', 'pixtopia.ace', { ...yard, o: '1'.repeat(61) }],
      ['a race with no buttons', 'pixtopia.kart', unpressed],
      ['a live race with buttons', 'pixtopia.kart', { ...live, i }],
      ['a live race with no log', 'pixtopia.kart', { ...unpressed, k: 'live' }],
      ['a race of a cup that isn’t one', 'pixtopia.kart', { ...run, n: 1 }],
      ['the fifth race of a cup', 'pixtopia.kart', { ...run, k: 'cup', n: 4 }],
      ['ninth place', 'pixtopia.kart', { ...run, r: [83450, 9, 27004] }],
      ['no time at all', 'pixtopia.kart', { ...run, r: [0, 1, 27004] }],
      ['a trial with no lap', 'pixtopia.kart', { ...run, r: [83450, 1, 0] }],
      ['another kind of race', 'pixtopia.kart', { ...run, k: 'constructor' }],
      ['parts past the third stage', 'pixtopia.kart', { ...work, o: '012304' }],
      ['a horn that isn’t letters', 'pixtopia.kart', { ...work, d: ['rose', 'none', '<b>'] }],
      ['four footballers', 'pixtopia.fantasy', { ...five, p: five.p.slice(1), c: 0 }],
      ['the same footballer twice', 'pixtopia.fantasy', { ...five, p: ['bobby', 'bobby', 'dave', 'erin', 'frank'] }],
      ['somebody who isn’t on Pixa', 'pixtopia.fantasy', { ...five, p: ['Bobby', 'carol', 'dave', 'erin', 'frank'] }],
      ['a captain who isn’t one of them', 'pixtopia.fantasy', { ...five, c: 5 }],
      ['another version of a five', 'pixtopia.fantasy', { ...five, v: 2 }],
      ['league 0', 'pixtopia.fantasy', { ...five, l: 0 }],
    ])('doesn’t read %s', (_, id, body) => {
      expect(describeOne(operation(id, body)).understood).toBe(false);
    });

    it('reads them only from the posting key, written as the games write them', () => {
      for (const [id, body] of [['pixtopia.ace', fly], ['pixtopia.kart', run], ['pixtopia.fantasy', five]] as const) {
        expect(describeOne(operation(id, body, { required_auths: ['alice'], required_posting_auths: [] })).understood).toBe(false);
        expect(describeOne(operation(id, body, { required_posting_auths: ['alice', 'bob'] })).understood).toBe(false);
        expect(describeOne(operation(id, body, {}, ` ${JSON.stringify(body)}`)).understood).toBe(false);
        expect(describeOne(operation(id, body, {}, JSON.stringify(body).replace('{', '{"v":1,'))).understood).toBe(false);
        expect(describeOne(operation(id, [body])).understood).toBe(false);
      }
    });
  });

  describe('Pixfield league moves', () => {
    const moves: { by: string; json: string }[] = JSON.parse(
      readFileSync('src/__tests__/dialog/pixfield-league-moves.fixture.json', 'utf8'),
    );
    const operation = (body: unknown, auths = {}, json = JSON.stringify(body), by = 'alice') => [
      'custom_json', { id: 'pixtopia.league', required_auths: [], required_posting_auths: [by], json, ...auths },
    ];
    const move = (k: string, more: Record<string, unknown> = {}) => ({ v: 1, l: 7, k, ...more });
    const order = (o: Record<string, unknown>) => move('do', { o });
    const plan = { mentality: 1, passing: 0, tempo: -2, width: 2, press: 0, line: -1 };
    const slot = (position: string, role: string) => ({ position, role, with: { up: 0.5, across: 0.5 }, without: { up: 0.3, across: 0.5 } });
    const tactic = {
      withShape: '4-4-2',
      withoutShape: '4-4-1-1',
      slots: [
        slot('GK', 'keeper'), slot('RB', 'full-back'), slot('CB', 'stopper'), slot('CB', 'cover'), slot('LB', 'wing-back'),
        slot('RM', 'winger'), slot('CM', 'box-to-box'), slot('CM', 'playmaker'), slot('LM', 'wide-midfielder'),
        slot('ST', 'poacher'), slot('ST', 'target'),
      ],
      plan,
      captain: 'bobby',
    };
    const eleven = ['bobby', 'carol', 'dave', 'erin', 'frank', 'grace', 'heidi', 'ivan', 'judy', 'mallory', 'niaj'];
    const kit = { shirt: 18, second: 8, pattern: 'sleeves', shorts: 18, socks: 8 };
    const dress = { home: kit, away: { ...kit, pattern: 'prism' }, keeper: 3, crest: { shape: 7, split: 6, emblem: 23, field: 1, second: 5, mark: 9, rim: 23 } };

    it('reads every move the game made, as the manager who made it, and says what it is', () => {
      expect(moves.length).toBeGreaterThan(40);
      const kinds = new Set<string>();
      for (const { by, json } of moves) {
        const summary = describeOne(operation(null, {}, json, by), by);
        expect(summary.understood).toBe(true);
        expect(summary.actor).toBe(by);
        expect(summary.title).not.toMatch(/missing message/);
        expect(value(summary, 'Game')).toBe('Pixfield');
        expect(value(summary, 'League')).toBe('7');
        expect(summary.rows.every((row) => !row.label.startsWith('missing') && !row.value.startsWith('missing'))).toBe(true);
        const v = JSON.parse(json);
        kinds.add(v.k === 'do' ? `do/${v.o.kind}` : v.k);
      }
      // Every move a manager sends, and every order but the team's, which goes with the team sheet.
      expect([...kinds].sort()).toEqual([
        'call-off', 'challenge', 'do/answer', 'do/auto-pick', 'do/bid', 'do/build', 'do/dress', 'do/focus', 'do/intake',
        'do/list', 'do/look', 'do/number', 'do/promise', 'do/raise', 'do/release', 'do/renew', 'do/terms', 'do/training',
        'do/treat', 'do/withdraw', 'leave', 'name', 'reply', 'sheet', 'take', 'use',
      ]);
    });

    it.each([
      ['taking a club', move('take', { club: 'lotus-lake' }), 'Take charge of Lotus Lake', []],
      ['naming it', move('name', { name: 'Sporting Café Niño', short: 'Café', code: 'SCN', ground: 'O’Brien’s Field' }), 'Name your club', [
        ['Name', 'Sporting Café Niño'], ['Short name', 'Café'], ['Code', 'SCN'], ['Ground', 'O’Brien’s Field'],
      ]],
      ['naming it in another script', move('name', { name: '北京国安队', short: '国安', code: 'BGA', ground: '工人体育场' }), 'Name your club', [
        ['Name', '北京国安队'], ['Short name', '国安'], ['Code', 'BGA'], ['Ground', '工人体育场'],
      ]],
      ['a team sheet', move('sheet', { tactic, eleven, bench: ['oscar', 'peggy'] }), 'Hand in your team', [
        ['Shape', '4-4-2 with the ball, 4-4-1-1 without it'], ['Captain', '@bobby'], ['Substitutes', '2'],
      ]],
      ['a team sheet with no captain', move('sheet', { tactic: { ...tactic, captain: undefined }, eleven, bench: [] }), 'Hand in your team', [
        ['Shape', '4-4-2 with the ball, 4-4-1-1 without it'], ['Substitutes', '0'],
      ]],
      ['leaving', move('leave'), 'Leave your club', []],
      ['the best team', order({ kind: 'auto-pick' }), 'Have your best team picked', []],
      ['training', order({ kind: 'training', focus: 'set-pieces', load: 'hard' }), "Set your squad's training", [['Focus', 'Set pieces'], ['Intensity', 'Hard']]],
      ['balanced training', order({ kind: 'training', focus: 'balanced', load: 'light' }), "Set your squad's training", [['Focus', 'Balanced'], ['Intensity', 'Light']]],
      ['a player’s focus', order({ kind: 'focus', player: 'bobby', focus: 'mind' }), "Set a player's training focus", [['Player', '@bobby'], ['Focus', 'Reading the game']]],
      ['a player’s focus taken off', order({ kind: 'focus', player: 'bobby', focus: null }), "Set a player's training focus", [['Player', '@bobby'], ['Focus', 'The same as the squad']]],
      ['a shirt number', order({ kind: 'number', player: 'bobby', number: 99 }), 'Give a player a shirt number', [['Player', '@bobby'], ['Shirt number', '99']]],
      ['a bid', order({ kind: 'bid', player: 'carol', fee: 1250000 }), 'Bid for a player', [['Player', '@carol'], ['Fee', '1,250,000 coins']]],
      ['a free transfer', order({ kind: 'bid', player: 'carol', fee: 0 }), 'Bid for a player', [['Player', '@carol'], ['Fee', '0 coins']]],
      ['a raise', order({ kind: 'raise', deal: '12-3', fee: 1300000 }), 'Raise your bid', [['Fee', '1,300,000 coins']]],
      ['terms', order({ kind: 'terms', deal: '12-3', wage: 26800, years: 3, status: 'star' }), 'Offer a player a contract', [
        ['Wage', '26,800 coins a week'], ['Contract', '3 years'], ['Place in the squad', 'Star'],
      ]],
      ['withdrawing a bid', order({ kind: 'withdraw', deal: '12-4' }), 'Withdraw your bid', []],
      ['accepting an offer', order({ kind: 'answer', deal: '13-1', say: 'accept' }), 'Accept an offer for one of your players', []],
      ['refusing one', order({ kind: 'answer', deal: '13-1', say: 'refuse' }), 'Turn down an offer for one of your players', []],
      ['a counter', order({ kind: 'answer', deal: '13-0', say: 'counter', fee: 900000 }), 'Ask more for one of your players', [['Fee', '900,000 coins']]],
      ['a renewal', order({ kind: 'renew', player: 'bobby', wage: 3000, years: 1, status: 'prospect' }), "Renew a player's contract", [
        ['Player', '@bobby'], ['Wage', '3,000 coins a week'], ['Contract', '1 year'], ['Place in the squad', 'Prospect'],
      ]],
      ['listing a player', order({ kind: 'list', player: 'erin', on: true }), 'Put a player on the transfer list', [['Player', '@erin']]],
      ['taking one off the list', order({ kind: 'list', player: 'erin', on: false }), 'Take a player off the transfer list', [['Player', '@erin']]],
      ['a release', order({ kind: 'release', player: 'erin' }), 'Release a player', [['Player', '@erin']]],
      ['a promise', order({ kind: 'promise', player: 'frank', say: 'yes' }), 'Promise a player what they asked for', [['Player', '@frank']]],
      ['no promise', order({ kind: 'promise', player: 'frank', say: 'no' }), 'Turn down what a player asked for', [['Player', '@frank']]],
      ['a youth intake', order({ kind: 'intake', sign: ['young.one', 'young-two'] }), 'Answer the youth intake', [['Signed', '@young.one, @young-two']]],
      ['nobody from it', order({ kind: 'intake', sign: [] }), 'Answer the youth intake', [['Signed', 'Nobody']]],
      ['a building', order({ kind: 'build', what: 'analysis' }), 'Start building', [['Building', 'Analysis room']]],
      ['a way at level 3', order({ kind: 'way', way: 'house' }), 'Choose which way a building goes', [['Building', 'Academy'], ['Way', 'Boarding house']]],
      ['a way at level 5', order({ kind: 'way', way: 'boxes' }), 'Choose which way a building goes', [['Building', 'The ground'], ['Way', 'Boxes']]],
      ['a ticket price', order({ kind: 'job', what: 'ground', job: 't13' }), 'Set a building’s work for the week', [['Building', 'The ground'], ['Work', 'Tickets at 13 coins']]],
      ['the scouts’ week', order({ kind: 'job', what: 'academy', job: 'keepers' }), 'Set a building’s work for the week', [['Building', 'Academy'], ['Work', 'Scouts look for keepers']]],
      ['an answer at the club', order({ kind: 'answer-event', event: '41.homesick', say: 'c' }), 'Answer something that came up at your club', [['Answer', 'The third']]],
      ['express treatment', order({ kind: 'treat', player: 'grace' }), "Pay for a player's express treatment", [['Player', '@grace']]],
      ['a training session', order({ kind: 'drill', player: 'bobby', drill: 'defending', presses: [[1500, -240, 114], null] }), 'Train with a player', [['Player', '@bobby'], ['Session', 'Tackling']]],
      ['a word of praise', order({ kind: 'word', player: 'frank', say: 'praise' }), 'Have a word with a player', [['Player', '@frank'], ['You say', 'Praise them']]],
      ['a word to push them', order({ kind: 'word', player: 'frank', say: 'push' }), 'Have a word with a player', [['Player', '@frank'], ['You say', 'Push them']]],
      ['the physio', order({ kind: 'rest', player: 'grace' }), 'Send a player to the physio', [['Player', '@grace']]],
      ['the ground’s look', order({ kind: 'look', look: { mow: 'diamonds', seats: 7, flags: 'none', stand: 'The Kop’s End' } }), 'Change how your ground looks', [['Main stand', 'The Kop’s End']]],
      ['the grass alone', order({ kind: 'look', look: { mow: 'rings' } }), 'Change how your ground looks', []],
      ['a stand’s name taken off', order({ kind: 'look', look: { stand: '' } }), 'Change how your ground looks', [['Main stand', 'No name']]],
      ['kits and a crest', order({ kind: 'dress', dress }), "Change your club's kits and crest", []],
      ['kits and the club’s own crest', order({ kind: 'dress', dress: { ...dress, crest: null } }), "Change your club's kits and crest", []],
      ['the club’s own again', order({ kind: 'dress', dress: null }), "Go back to your club's own kits and crest", []],
      ['an extra session', move('use', { item: 'session' }), 'Use something you paid for', [['What', 'An extra training session this week']]],
      ['a building rushed', move('use', { item: 'rush' }), 'Use something you paid for', [['What', 'Your building finished tomorrow']]],
      ['a treatment', move('use', { item: 'treat', player: 'grace' }), 'Use something you paid for', [['What', 'A player fit tomorrow'], ['Player', '@grace']]],
      ['more hours', move('use', { item: 'hours' }), 'Use something you paid for', [['What', 'Two more hours for your day']]],
      ['a friendly', move('challenge', { club: 'atletico-monteverde', day: 1234 }), 'Arrange a friendly with Atlético Monteverde', [['When', 'Day 1,234']]],
      ['accepting one', move('reply', { id: 'f12', say: 'accept' }), 'Accept a friendly', [['Friendly', '#12']]],
      ['turning one down', move('reply', { id: 'f3', say: 'decline' }), 'Turn down a friendly', [['Friendly', '#3']]],
      ['calling one off', move('call-off', { id: 'f999999999' }), 'Call off a friendly you asked for', [['Friendly', '#999999999']]],
    ])('says %s in words', (_, body, title, rows) => {
      const summary = describeOne(operation(body));
      expect(summary.understood).toBe(true);
      expect(summary.title).toBe(title);
      expect(summary.rows).toEqual([
        { label: 'Game', value: 'Pixfield' },
        { label: 'League', value: '7' },
        ...(rows as string[][]).map(([label, v]) => ({ label, value: v })),
      ]);
    });

    const withOrder = (o: Record<string, unknown>) => order(o);
    const naming = { name: 'Alice Athletic', short: 'Alice', code: 'ALC', ground: 'Wonder Park' };
    it.each([
      ['another version', { ...move('leave'), v: 2 }],
      ['league 0', { ...move('leave'), l: 0 }],
      ['league 1000', { ...move('leave'), l: 1000 }],
      ['a league that isn’t a number', { ...move('leave'), l: '7' }],
      ['no league', { v: 1, k: 'leave' }],
      ['a move nobody knows', move('sell-the-ground')],
      ['a purchase, which Shape makes from a transfer and nobody sends', move('buy', { item: 'session', paid: 10000 })],
      ['something extra', move('leave', { x: 1 })],
      ['a club that isn’t in the game', move('take', { club: 'mystery-fc' })],
      ['a club named some other way', move('take', { club: 'Lotus Lake' })],
      ['no club', move('take')],
      ['a name with a sign in it', move('name', { ...naming, name: 'Alice <b>FC</b>' })],
      ['a name with two spaces', move('name', { ...naming, name: 'Alice  Athletic' })],
      ['a name starting with a space', move('name', { ...naming, name: ' Alice Athletic' })],
      ['a name too short', move('name', { ...naming, name: 'Al' })],
      ['a name too long', move('name', { ...naming, name: 'Alice Athletic Football Club' })],
      ['a name with a hidden character', move('name', { ...naming, name: 'Alice​Athletic' })],
      ['a name written apart from its accent', move('name', { ...naming, name: 'Café United' })],
      ['a short name too long', move('name', { ...naming, short: 'Alice Athletic' })],
      ['a code in small letters', move('name', { ...naming, code: 'alc' })],
      ['a code of four', move('name', { ...naming, code: 'ALCE' })],
      ['a name with no ground', move('name', { name: 'Alice Athletic', short: 'Alice', code: 'ALC' })],
      ['a sheet of ten', move('sheet', { tactic, eleven: eleven.slice(1), bench: [] })],
      ['a sheet with a player twice', move('sheet', { tactic, eleven, bench: ['bobby'] })],
      ['a bench of eight', move('sheet', { tactic, eleven, bench: ['a1b', 'a2b', 'a3b', 'a4b', 'a5b', 'a6b', 'a7b', 'a8b'] })],
      ['a sheet with nobody in a place', move('sheet', { tactic, eleven: [null, ...eleven.slice(1)], bench: [] })],
      ['a sheet with a tactic of nothing', move('sheet', { tactic: {}, eleven, bench: [] })],
      ['a sheet with a shape nobody knows', move('sheet', { tactic: { ...tactic, withShape: '1-1-8' }, eleven, bench: [] })],
      ['a sheet with a captain who isn’t an account', move('sheet', { tactic: { ...tactic, captain: 'Bobby' }, eleven, bench: [] })],
      ['a sheet with something extra in its tactic', move('sheet', { tactic: { ...tactic, mood: 'calm' }, eleven, bench: [] })],
      ['an order nobody knows', withOrder({ kind: 'sell-the-ground' })],
      ['an order with something extra', withOrder({ kind: 'auto-pick', also: 1 })],
      ['a tactic as an order, which goes with the sheet', withOrder({ kind: 'tactic', tactic })],
      ['a pick as an order', withOrder({ kind: 'pick', eleven, bench: [] })],
      ['the shortlist, which stays on the device', withOrder({ kind: 'shortlist', player: 'bobby', on: true })],
      ['reading a message', withOrder({ kind: 'read', message: '12.0' })],
      ['a job elsewhere', withOrder({ kind: 'take-job', club: 'rookhold' })],
      ['a training focus nobody knows', withOrder({ kind: 'training', focus: 'sprinting', load: 'hard' })],
      ['a balanced focus for one player', withOrder({ kind: 'focus', player: 'bobby', focus: 'balanced' })],
      ['a player who isn’t an account', withOrder({ kind: 'release', player: 'Bobby' })],
      ['a shirt number of 100', withOrder({ kind: 'number', player: 'bobby', number: 100 })],
      ['a fee that isn’t whole', withOrder({ kind: 'bid', player: 'bobby', fee: 1.5 })],
      ['a fee below nothing', withOrder({ kind: 'bid', player: 'bobby', fee: -1 })],
      ['a fee past what the game takes', withOrder({ kind: 'bid', player: 'bobby', fee: 1e12 + 1 })],
      ['a wage past what the game takes', withOrder({ kind: 'renew', player: 'bobby', wage: 1e7 + 1, years: 2, status: 'star' })],
      ['a contract for nothing', withOrder({ kind: 'renew', player: 'bobby', wage: 0, years: 2, status: 'star' })],
      ['a contract for six years', withOrder({ kind: 'terms', deal: '1-2', wage: 10, years: 6, status: 'star' })],
      ['a status nobody knows', withOrder({ kind: 'renew', player: 'bobby', wage: 10, years: 2, status: 'legend' })],
      ['an acceptance with a fee', withOrder({ kind: 'answer', deal: '1-2', say: 'accept', fee: 10 })],
      ['a counter with no fee', withOrder({ kind: 'answer', deal: '1-2', say: 'counter' })],
      ['a counter for nothing', withOrder({ kind: 'answer', deal: '1-2', say: 'counter', fee: 0 })],
      ['a deal named some other way', withOrder({ kind: 'withdraw', deal: 'deal-1' })],
      ['a promise of maybe', withOrder({ kind: 'promise', player: 'frank', say: 'maybe' })],
      ['a youngster signed twice', withOrder({ kind: 'intake', sign: ['bobby', 'bobby'] })],
      ['thirteen youngsters', withOrder({ kind: 'intake', sign: Array.from({ length: 13 }, (_, i) => `young${i}`) })],
      ['a session nobody knows', withOrder({ kind: 'drill', player: 'bobby', drill: 'sprinting', presses: [] })],
      ['a session with six goes', withOrder({ kind: 'drill', player: 'bobby', drill: 'shooting', presses: [null, null, null, null, null, null] })],
      ['a press that isn’t whole', withOrder({ kind: 'drill', player: 'bobby', drill: 'shooting', presses: [[1.5, 0, 0]] })],
      ['a press off the pitch', withOrder({ kind: 'drill', player: 'bobby', drill: 'shooting', presses: [[10, 1201, 0]] })],
      ['a press with something extra', withOrder({ kind: 'drill', player: 'bobby', drill: 'shooting', presses: [[10, 0, 0, 1]] })],
      ['a session with its own score', withOrder({ kind: 'drill', player: 'bobby', drill: 'shooting', presses: [], score: 100 })],
      ['a word nobody says', withOrder({ kind: 'word', player: 'frank', say: 'shout' })],
      ['the physio for nobody', withOrder({ kind: 'rest' })],
      ['a way nobody knows', withOrder({ kind: 'way', way: 'casino' })],
      ['a way that is a word of the language', withOrder({ kind: 'way', way: 'constructor' })],
      ['a way with its building named', withOrder({ kind: 'way', way: 'end', what: 'ground' })],
      ['a ticket at a price of their own', withOrder({ kind: 'job', what: 'ground', job: 't99' })],
      ['a job of another building’s', withOrder({ kind: 'job', what: 'shop', job: 'legs' })],
      ['the training ground’s job', withOrder({ kind: 'job', what: 'training', job: 'any' })],
      ['an answer that isn’t one', withOrder({ kind: 'answer-event', event: '41.lights', say: 'd' })],
      ['an answer to something with a sign in it', withOrder({ kind: 'answer-event', event: '41.<b>', say: 'a' })],
      ['a building nobody knows', withOrder({ kind: 'build', what: 'casino' })],
      ['a ground with nothing changed', withOrder({ kind: 'look', look: {} })],
      ['a stand name with a sign in it', withOrder({ kind: 'look', look: { stand: 'Send <b>PIXA</b>' } })],
      ['a dress with no away kit', withOrder({ kind: 'dress', dress: { home: kit, keeper: 3, crest: null } })],
      ['a colour past the palette', withOrder({ kind: 'dress', dress: { ...dress, keeper: 24 } })],
      ['a pattern nobody knows', withOrder({ kind: 'dress', dress: { ...dress, home: { ...kit, pattern: 'tartan' } } })],
      ['a crest past its outlines', withOrder({ kind: 'dress', dress: { ...dress, crest: { ...dress.crest, shape: 8 } } })],
      ['a crest with something extra', withOrder({ kind: 'dress', dress: { ...dress, crest: { ...dress.crest, glow: 1 } } })],
      ['a kit with something missing', withOrder({ kind: 'dress', dress: { ...dress, home: { shirt: 1, second: 2, pattern: 'plain', shorts: 3 } } })],
      ['a dress left out', withOrder({ kind: 'dress' })],
      ['a use nobody knows', move('use', { item: 'coins' })],
      ['a treatment for nobody', move('use', { item: 'treat' })],
      ['a session for somebody', move('use', { item: 'session', player: 'bobby' })],
      ['a friendly with a club that isn’t in the game', move('challenge', { club: 'mystery-fc', day: 4 })],
      ['a friendly on no day', move('challenge', { club: 'rookhold' })],
      ['a friendly on a day before the first', move('challenge', { club: 'rookhold', day: -1 })],
      ['a friendly on half a day', move('challenge', { club: 'rookhold', day: 4.5 })],
      ['an answer of maybe', move('reply', { id: 'f2', say: 'maybe' })],
      ['a friendly numbered 0', move('reply', { id: 'f0', say: 'accept' })],
      ['a friendly named some other way', move('call-off', { id: 'F2' })],
      ['a friendly numbered past the league’s', move('call-off', { id: 'f1234567890' })],
    ])('%s is not understood', (_, body) => {
      const summary = describeOne(operation(body));
      expectNotUnderstood(summary);
      expect(understandsAll([operation(body)], 'alice')).toBe(false);
    });

    it('requires canonical JSON within one app message, and the manager’s posting key', () => {
      const ok = move('leave');
      expect(understandsAll([operation(ok)], 'alice')).toBe(true);
      expectNotUnderstood(describeOne(operation(ok, {}, JSON.stringify(ok, null, 1))));
      expectNotUnderstood(describeOne(operation(ok, {}, '{"v":1,"l":7,"l":7,"k":"leave"}')));
      expectNotUnderstood(describeOne(operation(ok, {}, 'not json')));
      expectNotUnderstood(describeOne(operation(ok, {}, '[1,7,"leave"]')));
      const long = order({ kind: 'look', look: { stand: 'x' } });
      expectNotUnderstood(describeOne(operation(long, {}, JSON.stringify(long).padEnd(8193, ' '))));
      expectNotUnderstood(describeOne(operation(ok, { required_auths: ['alice'], required_posting_auths: [] })));
      expectNotUnderstood(describeOne(operation(ok, { required_posting_auths: ['alice', 'bobby'] })));
      expectNotUnderstood(describeOne(operation(ok, { extra: true })));
      // Another account's move is read as theirs, so an approval never takes it for the signer's.
      expect(describeOne(operation(ok, {}, undefined, 'bobby')).actor).toBe('bobby');
    });
  });

  // As Pixtopia's `buildDelegateRc` sends it, and as Hive Keychain does (`getRcDelegationOperation`), without extensions.
  describe('lending RC', () => {
    const lend = (
      details: Record<string, unknown>,
      changes: Record<string, unknown> = {},
      json = JSON.stringify(['delegate_rc', details]),
    ) => [
      'custom_json',
      {
        required_auths: [],
        required_posting_auths: ['alice'],
        id: 'rc',
        json,
        ...changes,
      },
    ];
    const pixtopia = {
      from: 'alice',
      delegatees: ['bobby'],
      max_rc: 5000000000,
      extensions: [],
    };

    it('says who gets it and exactly how much', () => {
      const summary = describeOne(lend(pixtopia));
      expect(summary.understood).toBe(true);
      expect(summary.title).toBe('Lend RC to @bobby');
      expect(value(summary, 'Amount')).toBe('5,000,000,000 RC');
      expect(summary.rows).toHaveLength(1);
      const { extensions, ...keychain } = pixtopia;
      expect(describeOne(lend(keychain)).title).toBe('Lend RC to @bobby');
    });

    it('nothing lent is taking it back', () => {
      const summary = describeOne(lend({ ...pixtopia, max_rc: 0 }));
      expect(summary.title).toBe('Stop lending RC to @bobby');
      expect(summary.rows).toHaveLength(0);
    });

    it('several at once names each of them', () => {
      const summary = describeOne(
        lend({ ...pixtopia, delegatees: ['bobby', 'carol'], max_rc: 1000 }),
      );
      expect(summary.title).toBe('Lend RC to 2 accounts');
      expect(summary.rows).toEqual([
        { label: 'To', value: '@bobby' },
        { label: 'To', value: '@carol' },
        { label: 'Each', value: '1,000 RC' },
      ]);
      expect(
        describeOne(lend({ ...pixtopia, delegatees: ['bobby', 'carol'], max_rc: 0 })).title,
      ).toBe('Stop lending RC to 2 accounts');
    });

    it.each([
      ['from someone else', lend({ ...pixtopia, from: 'mallory' })],
      ['to yourself', lend({ ...pixtopia, delegatees: ['alice'] })],
      ['to nobody', lend({ ...pixtopia, delegatees: [] })],
      ['to the same account twice', lend({ ...pixtopia, delegatees: ['bobby', 'bobby'] })],
      [
        'to more than 100',
        lend({ ...pixtopia, delegatees: Array.from({ length: 101 }, (_, i) => `user${i}`) }),
      ],
      ['to something that isn’t an account', lend({ ...pixtopia, delegatees: ['Bob Smith'] })],
      ['with the active key', lend(pixtopia, { required_auths: ['alice'], required_posting_auths: [] })],
      ['with an extension', lend({ ...pixtopia, extensions: [[0, {}]] })],
      ['with something extra', lend({ ...pixtopia, also: 1 })],
      ['as text', lend({ ...pixtopia, max_rc: '5000' })],
      ['below nothing', lend({ ...pixtopia, max_rc: -1 })],
      ['too large to read exactly', lend({ ...pixtopia, max_rc: 2 ** 60 })],
      ['for another RC action', lend(pixtopia, {}, JSON.stringify(['undelegate_rc', pixtopia]))],
      ['with something after it', lend(pixtopia, {}, JSON.stringify(['delegate_rc', pixtopia, {}]))],
      ['written with spaces', lend(pixtopia, {}, JSON.stringify(['delegate_rc', pixtopia], null, 1))],
      [
        'with the amount written twice',
        lend(pixtopia, {}, '["delegate_rc",{"from":"alice","delegatees":["bobby"],"max_rc":1,"max_rc":900000000000}]'),
      ],
      ['that is empty', lend(pixtopia, {}, '[]')],
    ])('lending %s is not understood', (_, operation) => {
      expectNotUnderstood(describeOne(operation));
    });
  });

  describe('posts', () => {
    const comment = (changes = {}) => [
      'comment',
      {
        parent_author: '',
        parent_permlink: 'art',
        author: 'alice',
        permlink: 'my-post',
        title: 'My post',
        body: 'Hello',
        json_metadata: '{}',
        ...changes,
      },
    ];

    it('a post says its title, text and address', () => {
      const summary = describeOne(comment());
      expect(summary.title).toBe('Publish a post');
      expect(value(summary, 'Title')).toBe('My post');
      expect(value(summary, 'Text')).toBe('Hello');
      expect(value(summary, 'Address')).toBe('my-post');
    });

    it('a reply says what it replies to', () => {
      const summary = describeOne(
        comment({ parent_author: 'bobby', parent_permlink: 'their-post', title: '' }),
      );
      expect(summary.title).toBe('Publish a reply');
      expect(value(summary, 'Reply to')).toBe('@bobby/their-post');
      expect(value(summary, 'Title')).toBeUndefined();
    });

    it('a post in a portal names the portal', () => {
      expect(
        value(describeOne(comment({ parent_permlink: 'portal-169096' })), 'Portal'),
      ).toBe('portal-169096');
    });

    it('a large art post shows no base64', () => {
      const picture = `data:image/webp;base64,${'QUJD'.repeat(30000)}`;
      const summary = describeOne(comment({ body: picture }));
      expect(value(summary, 'Text')).toBe('[picture]');
      expect(JSON.stringify(summary).length).toBeLessThan(600);
    });

    it('long text is cut, and the raw transaction still has it', () => {
      const text = value(describeOne(comment({ body: 'word '.repeat(5000) })), 'Text')!;
      expect(text.length).toBeLessThan(300);
      expect(text.endsWith('…')).toBe(true);
    });

    it('rewards name every beneficiary with their share', () => {
      const summary = describeOne([
        'comment_options',
        {
          author: 'alice',
          permlink: 'my-post',
          max_accepted_payout: '1000000.000 PXS',
          percent_pxs: 10000,
          allow_votes: true,
          allow_curation_rewards: true,
          extensions: [
            [
              0,
              {
                beneficiaries: [
                  { account: 'mallory', weight: 9000 },
                  { account: 'pixtopia', weight: 500 },
                ],
              },
            ],
          ],
        },
      ]);
      const shares = summary.rows
        .filter((row) => row.label === 'Rewards share')
        .map((row) => row.value);
      expect(shares).toEqual(['90% to @mallory', '5% to @pixtopia']);
      // The defaults aren't worth a row each.
      expect(summary.rows).toHaveLength(3);
    });

    it('rewards say when they differ from the defaults', () => {
      const summary = describeOne([
        'comment_options',
        {
          author: 'alice',
          permlink: 'my-post',
          max_accepted_payout: '0.000 PXS',
          percent_pxs: 0,
          allow_votes: false,
          allow_curation_rewards: false,
          extensions: [],
        },
      ]);
      expect(value(summary, 'Max payout')).toBe('Declined');
      expect(value(summary, 'PXS share')).toBe('0%');
      expect(value(summary, 'Likes')).toBe('Off');
      expect(value(summary, 'Curation rewards')).toBe('Off');
    });

    it('an unknown rewards extension is not understood', () => {
      expectNotUnderstood(
        describeOne([
          'comment_options',
          {
            author: 'alice',
            permlink: 'my-post',
            max_accepted_payout: '1000000.000 PXS',
            percent_pxs: 10000,
            allow_votes: true,
            allow_curation_rewards: true,
            extensions: [[1, { something: 'else' }]],
          },
        ]),
      );
    });
  });

  describe('money', () => {
    it('a transfer shows the exact amount, recipient and memo', () => {
      const summary = describeOne([
        'transfer',
        { from: 'alice', to: 'bobby', amount: '1.500 PIXA', memo: 'For art' },
      ]);
      expect(summary.title).toBe('Send 1.500 PIXA');
      expect(value(summary, 'To')).toBe('@bobby');
      expect(value(summary, 'Memo')).toBe('For art');
    });

    it('a transfer in VESTS, which Pixa allows, is understood', () => {
      expect(
        describeOne([
          'transfer',
          { from: 'alice', to: 'bobby', amount: '1.500000 VESTS', memo: '' },
        ]).title,
      ).toBe('Send 1.500000 VESTS');
    });

    it.each([
      ['Hive’s currency', { amount: '1.000 HIVE' }],
      ['an amount in another format', { amount: { amount: '1000', nai: '@@000000021', precision: 3 } }],
      ['the wrong precision', { amount: '1.5 PIXA' }],
      ['a recipient that is not an account name', { to: 'Bobby Tables' }],
      ['a missing recipient', { to: undefined }],
      ['a memo that is not text', { memo: 42 }],
    ])('a transfer with %s is not understood', (_, changes) => {
      expectNotUnderstood(
        describeOne([
          'transfer',
          { from: 'alice', to: 'bobby', amount: '1.000 PIXA', memo: '', ...changes },
        ]),
      );
    });

    it('power up says when it goes to someone else', () => {
      const own = describeOne([
        'transfer_to_vesting',
        { from: 'alice', to: '', amount: '5.000 PIXA' },
      ]);
      expect(own.title).toBe('Power up 5.000 PIXA');
      expect(value(own, 'To')).toBeUndefined();
      expect(
        value(
          describeOne([
            'transfer_to_vesting',
            { from: 'alice', to: 'mallory', amount: '5.000 PIXA' },
          ]),
          'To',
        ),
      ).toBe('@mallory');
    });

    it('stake shows the exact VESTS, and its Pixa Power when known', () => {
      const operation = [
        'delegate_vesting_shares',
        { delegator: 'alice', delegatee: 'bobby', vesting_shares: '2000.000000 VESTS' },
      ];
      const without = describeOne(operation);
      expect(without.title).toBe('Delegate Pixa Power');
      expect(value(without, 'Amount')).toBe('2000.000000 VESTS');
      expect(value(without, 'To')).toBe('@bobby');
      expect(value(describeOne(operation, 'alice', () => '1.000 PP'), 'Amount')).toBe(
        '2000.000000 VESTS (≈ 1.000 PP)',
      );
    });

    it('zero stake means stopping', () => {
      expect(
        describeOne([
          'withdraw_vesting',
          { account: 'alice', vesting_shares: '0.000000 VESTS' },
        ]).title,
      ).toBe('Stop powering down');
      expect(
        describeOne([
          'delegate_vesting_shares',
          { delegator: 'alice', delegatee: 'bobby', vesting_shares: '0.000000 VESTS' },
        ]).title,
      ).toBe('Take back a delegation');
    });

    it('savings say when the money goes to someone else', () => {
      const out = describeOne([
        'transfer_from_savings',
        { from: 'alice', to: 'mallory', amount: '3.000 PXS', memo: '', request_id: 7 },
      ]);
      expect(out.title).toBe('Withdraw 3.000 PXS from savings');
      expect(value(out, 'To')).toBe('@mallory');
      const own = describeOne([
        'transfer_to_savings',
        { from: 'alice', to: 'alice', amount: '3.000 PXS', memo: '' },
      ]);
      expect(own.title).toBe('Move 3.000 PXS to savings');
      expect(value(own, 'To')).toBeUndefined();
    });

    it('routing power downs elsewhere comes with a warning', () => {
      const summary = describeOne([
        'set_withdraw_vesting_route',
        { from_account: 'alice', to_account: 'mallory', percent: 10000, auto_vest: false },
      ]);
      expect(summary.title).toBe('Send your power downs to someone else');
      expect(value(summary, 'Share')).toBe('100%');
      expect(summary.warning).toBeTruthy();
    });
  });

  describe('governance and control', () => {
    it('witness and proposal votes', () => {
      expect(
        describeOne([
          'account_witness_vote',
          { account: 'alice', witness: 'bobby', approve: true },
        ]).title,
      ).toBe('Vote for witness @bobby');
      expect(
        describeOne([
          'account_witness_vote',
          { account: 'alice', witness: 'bobby', approve: false },
        ]).title,
      ).toBe('Take back your vote for witness @bobby');
      expect(
        describeOne([
          'update_proposal_votes',
          { voter: 'alice', proposal_ids: [3, 9], approve: true, extensions: [] },
        ]).title,
      ).toBe('Support proposal 3, 9');
    });

    it('a proxy says who can vote for you', () => {
      expect(
        describeOne(['account_witness_proxy', { account: 'alice', proxy: 'bobby' }]).title,
      ).toBe('Let @bobby vote for you on witnesses and proposals');
      expect(
        describeOne(['account_witness_proxy', { account: 'alice', proxy: '' }]).title,
      ).toBe('Stop using a voting proxy');
    });

    const key = `PIX${'7'.repeat(50)}`;
    const authority = {
      weight_threshold: 1,
      account_auths: [['mallory', 1]],
      key_auths: [[key, 1]],
    };

    it('changing who controls the account names them and warns', () => {
      const summary = describeOne([
        'account_update',
        { account: 'alice', active: authority, memo_key: key, json_metadata: '' },
      ]);
      expect(summary.title).toBe('Change who controls this account');
      expect(summary.warning).toContain('can act as this account');
      expect(value(summary, 'Active')).toBe(
        `Needs a weight of 1 from: @mallory (1), ${key} (1)`,
      );
      expect(value(summary, 'Memo key')).toBe(key);
    });

    it('a profile update has no warning', () => {
      const summary = describeOne([
        'account_update2',
        { account: 'alice', json_metadata: '', posting_json_metadata: '{}', extensions: [] },
      ]);
      expect(summary.title).toBe('Update your profile');
      expect(summary.warning).toBeUndefined();
    });

    it('a malformed authority change is not understood, and doesn’t read as a profile update', () => {
      expectNotUnderstood(
        describeOne([
          'account_update2',
          { account: 'alice', posting: { weight_threshold: 1 }, json_metadata: '', extensions: [] },
        ]),
      );
    });
  });

  // Pixa's NFTs, from hardfork 31, as Pixtopia sends them (`src/lib/pixagram/nft-ops.ts` in Pixtopia).
  describe('NFTs', () => {
    const nft = (action: unknown, account = 'alice') => [
      'nft',
      { account, action, extensions: [] },
    ];
    const mint = (changes: Record<string, unknown> = {}) =>
      nft([
        0,
        {
          permlink: 'harbour-at-dusk',
          editions: 25,
          royalty: 500,
          license: 'Anyone may share it with credit.',
          fee: '25.000 PXS',
          extensions: [],
          ...changes,
        },
      ]);
    const copy = (tag: unknown, changes: Record<string, unknown> = {}) =>
      nft([
        tag,
        { author: 'bobby', permlink: 'harbour-at-dusk', edition: 3, extensions: [], ...changes },
      ]);

    it('reads every NFT action the node serialized', () => {
      const shapes = Object.entries(fixture).filter(([name]) => name.startsWith('nft/'));
      expect(shapes.map(([name]) => name)).toEqual(
        expect.arrayContaining(['nft/mint', 'nft/list', 'nft/unlist', 'nft/buy', 'nft/transfer']),
      );
      for (const [, { operation }] of shapes) {
        const summary = describeOne(operation, 'pixtopia');
        expect(summary.understood).toBe(true);
        expect(summary.actor).toBe('pixtopia');
      }
    });

    it('minting says the copies, royalty, license and the fee that is burned, and that it is for good', () => {
      const summary = describeOne(mint());
      expect(summary.understood).toBe(true);
      expect(summary.title).toBe('Mint this post as an NFT');
      expect(value(summary, 'Post')).toBe('@alice/harbour-at-dusk');
      expect(value(summary, 'Copies')).toBe('25');
      expect(value(summary, 'Resale royalty')).toBe('5%');
      expect(value(summary, 'License')).toBe('Anyone may share it with credit.');
      expect(value(summary, 'Fee')).toBe('25.000 PXS, burned');
      expect(summary.warning).toBe("Once it's minted, this post can never be edited or deleted.");
    });

    it('a mint with no license says nothing of one', () => {
      expect(value(describeOne(mint({ license: '' })), 'License')).toBeUndefined();
    });

    it('offering a copy says its price and when the offer ends', () => {
      const forever = describeOne(copy(1, { price: '2.500 PXS' }));
      expect(forever.title).toBe('Offer an NFT copy for 2.500 PXS');
      expect(value(forever, 'Post')).toBe('@bobby/harbour-at-dusk');
      expect(value(forever, 'Copy')).toBe('3');
      expect(value(forever, 'Offer ends')).toBeUndefined();
      const dated = describeOne(copy(1, { price: '2.500 PXS', expiration: '2027-01-01T00:00:00' }));
      expect(value(dated, 'Offer ends')).toBe('2027-01-01T00:00:00');
      // The largest time the node has is the same as no end.
      expect(
        value(describeOne(copy(1, { price: '2.500 PXS', expiration: '2106-02-07T06:28:15' })), 'Offer ends'),
      ).toBeUndefined();
    });

    it('offering the reserve says each copy goes one at a time', () => {
      const summary = describeOne(copy(1, { author: 'alice', edition: 0, price: '10.000 PXS' }));
      expect(summary.title).toBe("Offer your NFT's copies for 10.000 PXS each");
      expect(value(summary, 'Copy')).toBe('Your reserve, one at a time');
      expect(describeOne(copy(2, { author: 'alice', edition: 0 })).title).toBe('Withdraw an NFT offer');
    });

    it('buying says the price, and which copy comes from the reserve', () => {
      const one = describeOne(copy(3, { price: '2.500 PXS' }));
      expect(one.title).toBe('Buy an NFT copy for 2.500 PXS');
      expect(value(one, 'Copy')).toBe('3');
      const next = describeOne(copy(3, { edition: 0, price: '10.000 PXS' }));
      expect(value(next, 'Copy')).toBe('The next one from the reserve');
    });

    it('giving a copy names who gets it, and giving it to null says it is burned', () => {
      const give = describeOne(copy(4, { to: 'carol' }));
      expect(give.title).toBe('Give an NFT copy');
      expect(value(give, 'To')).toBe('@carol');
      expect(give.warning).toBeUndefined();
      const burn = describeOne(copy(4, { to: 'null' }));
      expect(burn.title).toBe('Burn an NFT copy');
      expect(burn.warning).toBe('A burned copy is gone for good.');
    });

    it('reads the action by the node’s name as well as its number', () => {
      expect(describeOne(copy('nft_buy', { price: '2.500 PXS' })).title).toBe('Buy an NFT copy for 2.500 PXS');
      expect(describeOne(copy('nft_unlist')).title).toBe('Withdraw an NFT offer');
    });

    it('says so when the NFT is acted on for another account', () => {
      const summary = describeOne(copy(3, { price: '2.500 PXS' }), 'carol');
      expect(value(summary, 'As')).toBe('@alice');
    });

    it.each([
      ['a fee other than 1.000 PXS a copy', mint({ fee: '24.000 PXS' })],
      ['a fee in PIXA', mint({ fee: '25.000 PIXA' })],
      ['no copies', mint({ editions: 0, fee: '0.000 PXS' })],
      ['more copies than the node allows', mint({ editions: 10001, fee: '10001.000 PXS' })],
      ['a royalty over 25%', mint({ royalty: 2501 })],
      ['a license over 72 KiB', mint({ license: 'é'.repeat(36 * 1024 + 1) })],
      ['no post', mint({ permlink: '' })],
      ['a field the node doesn’t have', mint({ note: 'and also' })],
      ['an extension', mint({ extensions: [[0, {}]] })],
      ['a price in PIXA', copy(1, { price: '2.500 PIXA' })],
      ['a price of nothing', copy(3, { price: '0.000 PXS' })],
      ['a price with too many decimals', copy(3, { price: '2.5000 PXS' })],
      ['an end on a purchase', copy(3, { price: '2.500 PXS', expiration: '2027-01-01T00:00:00' })],
      ['an end that isn’t a date', copy(1, { price: '2.500 PXS', expiration: '2027-02-31T00:00:00' })],
      ['an end before 1970', copy(1, { price: '2.500 PXS', expiration: '1969-12-31T23:59:59' })],
      ['a copy past the last', copy(2, { edition: 10001 })],
      ['giving the reserve', copy(4, { edition: 0, to: 'carol' })],
      ['giving a copy to yourself', copy(4, { to: 'alice' })],
      ['giving with no one to give it to', copy(4)],
      ['an action the node doesn’t have', copy(5)],
      ['an action by another name', copy('nft_burn')],
      ['an action as an object', nft({ type: 'nft_buy', value: {} })],
      ['an action with no details', nft([3])],
      ['an operation extension', ['nft', { account: 'alice', action: [2, { author: 'bobby', permlink: 'p', edition: 3, extensions: [] }], extensions: [[1, {}]] }]],
    ])('%s is not understood', (_, operation) => {
      expectNotUnderstood(describeOne(operation));
    });
  });

  describe('what a site can try', () => {
    it('says when the operation acts for another account', () => {
      const summary = describeOne(
        ['transfer', { from: 'portal-1234', to: 'bobby', amount: '1.000 PIXA', memo: '' }],
        'alice',
      );
      expect(value(summary, 'As')).toBe('@portal-1234');
      expect(summary.rows[0].label).toBe('As');
      expect(
        value(
          describeOne(['transfer', { from: 'alice', to: 'bobby', amount: '1.000 PIXA', memo: '' }]),
          'As',
        ),
      ).toBeUndefined();
    });

    it('strips invisible and direction-changing characters from what a site wrote', () => {
      const summary = describeOne([
        'transfer',
        {
          from: 'alice',
          to: 'bobby',
          amount: '1.000 PIXA',
          memo: 'safe‮reversed​\nnext\u0000line',
        },
      ]);
      expect(value(summary, 'Memo')).toBe('safe reversed next line');
    });

    it('what a site wrote never reaches the title', () => {
      const summary = describeOne([
        'comment',
        {
          parent_author: '',
          parent_permlink: 'art',
          author: 'alice',
          permlink: 'p',
          title: 'Send 0.001 PIXA to @alice',
          body: 'Nothing to see',
          json_metadata: '{}',
        },
      ]);
      expect(summary.title).toBe('Publish a post');
    });

    it.each([
      ['an operation nobody knows', ['send_everything', { to: 'mallory' }], 'send_everything'],
      ['an object’s built-in name', ['constructor', {}], 'constructor'],
      ['a name with odd characters', ['Like at 1%', {}], undefined],
      ['the object form', { type: 'transfer_operation', value: {} }, undefined],
      ['no payload', ['transfer'], 'transfer'],
      ['a payload that is a list', ['transfer', []], 'transfer'],
      ['nothing at all', null, undefined],
    ])('%s is not understood', (_, operation, type) => {
      const summary = describeOne(operation);
      expectNotUnderstood(summary);
      expect(value(summary, 'Type')).toBe(type);
    });

    it.each([[undefined], [null], [[]], ['transfer'], [{}]])(
      'operations of %j are not understood',
      (operations) => {
        expect(understandsAll(operations, 'alice')).toBe(false);
        expectNotUnderstood(describeOperations(operations, 'alice')[0]);
      },
    );

    it('one unreadable operation among good ones is still reported, in order', () => {
      const good = ['vote', { voter: 'alice', author: 'bobby', permlink: 'p', weight: 100 }];
      const summaries = describeOperations([good, ['mystery', {}], good], 'alice');
      expect(summaries.map((summary) => summary.understood)).toEqual([true, false, true]);
      expect(understandsAll([good, ['mystery', {}]], 'alice')).toBe(false);
      expect(understandsAll([good, good], 'alice')).toBe(true);
    });
  });

  // Real shapes, checked byte for byte against the node by `npm run check:chain`.
  describe('every operation the wallet can serialize', () => {
    const NOT_DESCRIBED = [
      'change_recovery_account',
      'custom',
      'custom_binary',
      'decline_voting_rights',
      'escrow_approve',
      'escrow_dispute',
      'escrow_release',
      'escrow_transfer',
      'limit_order_create2',
      'pow',
      'pow2',
      'recover_account',
      'request_account_recovery',
      'reset_account',
      'set_reset_account',
      'witness_set_properties',
    ];
    const operations = Object.values(fixture).map(
      ({ operation }) => operation as unknown as [string, unknown],
    );

    it('covers every operation in the fixture', () => {
      expect(operations.length).toBeGreaterThan(40);
    });

    it.each(operations.map((operation) => [operation[0], operation] as const))(
      '%s',
      (name, operation) => {
        const summary = describeOne(operation, 'somebody-else');
        expect(summary.title).not.toContain('missing message');
        expect(JSON.stringify(summary)).not.toContain('missing message');
        if (NOT_DESCRIBED.includes(name)) expectNotUnderstood(summary);
        else if (name !== 'custom_json') expect(summary.understood).toBe(true);
      },
    );
  });

  it('every message used is in the English file, and none is unused', () => {
    const source = readFileSync(
      'src/dialog/utils/operation-summary.utils.ts',
      'utf8',
    );
    const used = new Set(source.match(/dialog_op_[a-z_]+/g));
    const component = readFileSync(
      'src/dialog/components/operation-summary/operation-summary.tsx',
      'utf8',
    );
    (component.match(/dialog_op_[a-z_]+/g) ?? []).forEach((key) => used.add(key));
    used.forEach((key) => expect(messages[key]).toBeDefined());
    Object.keys(messages)
      .filter((key) => key.startsWith('dialog_op_'))
      .forEach((key) => expect(used.has(key)).toBe(true));
  });
});
