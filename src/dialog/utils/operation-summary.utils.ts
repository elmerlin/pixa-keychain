// A sign or broadcast request in words, for the person about to approve it. Any site can send one, so
// this is read as hostile: every value is checked strictly, and an operation that doesn't match exactly
// what's expected is reported as not understood, never guessed at. What a site wrote (titles, memos) only
// ever appears as a row's value, stripped of invisible characters, so it can't pass for the wallet speaking.

export type SummaryRow = { label: string; value: string };
export type OperationSummary = {
  title: string;
  rows: SummaryRow[];
  warning?: string;
  understood: boolean;
  actor?: string;
};
type ToPower = (vests: string) => string;
type Described = {
  actor: string;
  title: string;
  rows?: SummaryRow[];
  warning?: string;
};
type Fields = Record<string, unknown>;

class Unreadable extends Error {}

const say = (key: string, ...substitutions: string[]) =>
  chrome.i18n.getMessage(key, substitutions);

const ACCOUNT = /^[a-z][a-z0-9.-]{2,15}$/;
const LIQUID = /^\d+\.\d{3} (PIXA|PXS)$/;
const VESTS = /^\d+\.\d{6} VESTS$/;
const PUBLIC_KEY = /^PIX[1-9A-HJ-NP-Za-km-z]{40,60}$/;
const NULL_SIGNING_KEY = /^PIX1111111111111111111111111111111114T1Anm$/;
const OPERATION_NAME = /^[a-z0-9_]{1,64}$/;
const PICTURE = /data:image\/[a-z+.-]+;base64,[A-Za-z0-9+/=]+/g;
const INVISIBLE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu;
const BODY_PREVIEW = 280;
const LONGEST_MEMO = 2048;
const FULL_STRENGTH = 10000;
const DEFAULT_MAX_PAYOUT = '1000000.000 PXS';

const fields = (value: unknown): Fields => {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new Unreadable();
  return value as Fields;
};
const list = (value: unknown): unknown[] => {
  if (!Array.isArray(value)) throw new Unreadable();
  return value;
};
const string = (value: unknown) => {
  if (typeof value !== 'string') throw new Unreadable();
  return value;
};
const whole = (value: unknown, min = 0, max = Number.MAX_SAFE_INTEGER) => {
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    throw new Unreadable();
  }
  if (value < min || value > max) throw new Unreadable();
  return value;
};
const flag = (value: unknown) => {
  if (typeof value !== 'boolean') throw new Unreadable();
  return value;
};
const account = (value: unknown) => {
  if (typeof value !== 'string' || !ACCOUNT.test(value)) throw new Unreadable();
  return value;
};
const handle = (value: unknown) => `@${account(value)}`;
const matching = (pattern: RegExp, value: unknown) => {
  if (typeof value !== 'string' || !pattern.test(value)) throw new Unreadable();
  return value;
};
const liquid = (value: unknown) => matching(LIQUID, value);
const vests = (value: unknown) => matching(VESTS, value);
const anyAsset = (value: unknown) =>
  typeof value === 'string' && VESTS.test(value) ? value : liquid(value);
const isZero = (amount: string) => /^0+\.0+ /.test(amount);
const none = (value: unknown) => {
  if (list(value).length) throw new Unreadable();
};
const hasOwn = (table: object, key: string) =>
  Object.prototype.hasOwnProperty.call(table, key);
// A name from a fixed table, never one of an object's built-in properties.
const oneOf = <T>(table: Record<string, T>, value: unknown): T => {
  if (typeof value !== 'string' || !hasOwn(table, value)) throw new Unreadable();
  return table[value];
};

const clean = (value: string) =>
  value.replace(INVISIBLE, ' ').replace(/\s+/g, ' ').trim();
const shown = (value: unknown, longest?: number) => {
  const text = clean(string(value));
  return longest && text.length > longest
    ? `${text.slice(0, longest)}…`
    : text;
};
const postOf = (author: unknown, permlink: unknown) =>
  `${handle(author)}/${shown(permlink)}`;
const percent = (weight: number) => `${weight / 100}%`;

const row = (labelKey: string, value: string): SummaryRow => ({
  label: chrome.i18n.getMessage(labelKey),
  value,
});
const memoRow = (memo: unknown) => {
  const text = shown(memo, LONGEST_MEMO);
  return text ? [row('dialog_memo', text)] : [];
};
const toRow = (from: string, to: string) =>
  to && to !== from ? [row('dialog_to', handle(to))] : [];

const signedAuthor = (actor: string, value: unknown) => {
  if (account(value) !== actor) throw new Unreadable();
};

const follow = (actor: string, payload: unknown): Described => {
  const [kind, details] = list(payload);
  const v = fields(details);
  if (kind === 'follow') {
    signedAuthor(actor, v.follower);
    const what = JSON.stringify(list(v.what));
    const key =
      what === '["blog"]'
        ? 'dialog_op_follow'
        : what === '["ignore"]'
        ? 'dialog_op_mute'
        : what === '[]'
        ? 'dialog_op_unfollow'
        : null;
    if (!key) throw new Unreadable();
    return { actor, title: say(key, handle(v.following)) };
  }
  if (kind === 'reblog') {
    signedAuthor(actor, v.account);
    return {
      actor,
      title: say(v.delete ? 'dialog_op_unreblog' : 'dialog_op_reblog'),
      rows: [row('dialog_op_post', postOf(v.author, v.permlink))],
    };
  }
  throw new Unreadable();
};

const PORTAL_POST_ACTIONS: Record<string, string> = {
  pinPost: 'dialog_op_portal_pin',
  unpinPost: 'dialog_op_portal_unpin',
  mutePost: 'dialog_op_portal_mute',
  unmutePost: 'dialog_op_portal_unmute',
  flagPost: 'dialog_op_portal_flag',
};

const portal = (actor: string, payload: unknown): Described => {
  const [action, details] = list(payload);
  const v = fields(details);
  const where = row('dialog_op_portal', shown(v.community));
  switch (action) {
    case 'subscribe':
      return { actor, title: say('dialog_op_portal_join'), rows: [where] };
    case 'unsubscribe':
      return { actor, title: say('dialog_op_portal_leave'), rows: [where] };
    case 'setRole':
      return {
        actor,
        title: say('dialog_op_portal_role'),
        rows: [
          where,
          row('dialog_account', handle(v.account)),
          row('dialog_op_role', shown(v.role)),
        ],
      };
    case 'setUserTitle':
      return {
        actor,
        title: say('dialog_op_portal_title'),
        rows: [
          where,
          row('dialog_account', handle(v.account)),
          row('dialog_title', shown(v.title)),
        ],
      };
    case 'updateProps': {
      const props = fields(v.props);
      return {
        actor,
        title: say('dialog_op_portal_update'),
        rows: [
          where,
          ...(props.title ? [row('dialog_title', shown(props.title))] : []),
        ],
      };
    }
  }
  const key = oneOf(PORTAL_POST_ACTIONS, action);
  return {
    actor,
    title: say(key),
    rows: [
      where,
      row('dialog_op_post', postOf(v.account, v.permlink)),
      ...(v.notes ? [row('dialog_op_notes', shown(v.notes))] : []),
    ],
  };
};

// An object with exactly these keys, and maybe these others, so nothing rides along unread.
const exactly = (
  value: unknown,
  required: readonly string[],
  optional: readonly string[] = [],
) => {
  const v = fields(value);
  const keys = Object.keys(v);
  if (
    !required.every((key) => keys.includes(key)) ||
    !keys.every((key) => required.includes(key) || optional.includes(key))
  ) {
    throw new Unreadable();
  }
  return v;
};
// JSON exactly as JSON.stringify writes it: a repeated key, or a number written another way, could read
// one way here and another on chain.
const canonical = (json: unknown) => {
  const text = string(json);
  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new Unreadable();
  }
  if (JSON.stringify(payload) !== text) throw new Unreadable();
  return payload;
};
const counted = (value: number) =>
  String(value).replace(/\B(?=(\d{3})+$)/g, ',');

// Lending resource credits, as Pixa's node reads it: one account lending its own, to up to 100 others.
// The amount is what each of them ends up with from this account, not something added to it.
const MOST_RC_DELEGATEES = 100;
const lendRc = (actor: string, payload: unknown): Described => {
  const parts = list(payload);
  if (parts.length !== 2 || parts[0] !== 'delegate_rc') throw new Unreadable();
  const v = exactly(parts[1], ['from', 'delegatees', 'max_rc'], ['extensions']);
  signedAuthor(actor, v.from);
  if (v.extensions !== undefined) none(v.extensions);
  const to = list(v.delegatees).map(account);
  if (
    !to.length ||
    to.length > MOST_RC_DELEGATEES ||
    new Set(to).size !== to.length ||
    to.includes(actor)
  ) {
    throw new Unreadable();
  }
  const amount = whole(v.max_rc);
  const one = to.length === 1;
  const whom = one ? handle(to[0]) : String(to.length);
  return {
    actor,
    title: amount
      ? say(one ? 'dialog_op_rc_lend' : 'dialog_op_rc_lend_many', whom)
      : say(one ? 'dialog_op_rc_stop' : 'dialog_op_rc_stop_many', whom),
    rows: [
      ...(one ? [] : to.map((name) => row('dialog_to', handle(name)))),
      ...(amount
        ? [
            row(
              one ? 'dialog_amount' : 'dialog_op_rc_each',
              say('dialog_op_rc_amount', counted(amount)),
            ),
          ]
        : []),
    ],
  };
};

// Pixholm, Pixtopia's island game. A move is up to ten actions, read as the game reads them and no
// further. The dialog can't see the island, so it says what each action asks for, never whether it'll
// work. The numbers here are the game's rules (Pixtopia's `src/lib/game`).
const GAME_ID = 'pixtopia.game';
const MOST_GAME_ACTIONS = 10;
const ISLAND_SIDE = 14;
const MOST_TRAINED = 50;
const WAVES = 3;
const BANNER = { colours: 12, marks: 36 };
const MOST_PLACINGS = 400;
const SIDES = ['nw', 'ne', 'se', 'sw'];
// As Pixtopia's rules have them (`src/lib/game/rules.ts`, `looks.ts`).
const FACINGS = ['sw', 'se', 'ne', 'nw'];
const ISLAND_NAME = /^[A-Za-z](?:[A-Za-z]|[ '-](?=[A-Za-z])){1,22}[A-Za-z]$/;
// The slots one thing can wear a look of its own in, over the island's (`THING_SLOTS` in the game's `looks.ts`).
const THING_SLOTS = ['flowers', 'crystal', 'lanterns', 'roofs', 'houses'];
// The friends, by the kind of sprite each is, with their names (`FRIENDS` in Pixtopia's `stickers.ts`), which aren't
// translated anywhere.
const FRIEND_NAMES: Record<string, string> = {
  fluff: 'Puff',
  bear: 'Truffle',
  fox: 'Bracken',
  owl: 'Bluebell',
  lamb: 'Clover',
  mouse: 'Berry',
  frog: 'Lily',
  fawn: 'Maple',
};
const FRIEND_KINDS = Object.keys(FRIEND_NAMES);
// The sky garden: 4 by 4 tiles, grown with Renown to 6 by 6 at the most (`inGarden` in the game's `island.ts`,
// `GARDEN_GROWTH` in its `renown.ts`), and only halls, cottages and decor stand there (`gardenKind`).
const MOST_GARDEN = 6;
const GARDEN_KINDS = ['cottage', 'path', 'bench', 'lamp', 'arch', 'fountain', 'statue', 'pavilion', 'observatory', 'lodge', 'glasshouse'];
// Renown's things to do (the game's `renown.ts`): the day's lost things and lucky clouds, and the sky plants.
const FINDS = 3;
const CLOUD_CHOICES = 3;
const SKY_PLANTS: Record<string, string> = {
  moonlily: 'dialog_op_game_plant_moonlily',
  sunbell: 'dialog_op_game_plant_sunbell',
  starfern: 'dialog_op_game_plant_starfern',
  cloudrose: 'dialog_op_game_plant_cloudrose',
  dewcap: 'dialog_op_game_plant_dewcap',
  glowvine: 'dialog_op_game_plant_glowvine',
};
// The looks Renown alone buys (`ofRenown` in the game's `looks.ts`).
const RENOWN_LOOKS: Record<string, string> = {
  'garage-crystal': 'dialog_op_game_look_crystal_hangar',
  'flowers-starlight': 'dialog_op_game_look_starlight',
  'flowers-coral': 'dialog_op_game_look_coral',
  'crystal-sky': 'dialog_op_game_look_sky',
  'crystal-lime': 'dialog_op_game_look_lime',
  'lanterns-violet': 'dialog_op_game_look_violet',
  'lanterns-ember': 'dialog_op_game_look_ember',
  // Season 2's own, sold until the season ends, from block 2,763,424 (the game's `shop.ts`).
  'flowers-snowdrop': 'dialog_op_game_look_snowdrop',
  'crystal-orchid': 'dialog_op_game_look_orchid',
  'lanterns-firefly': 'dialog_op_game_look_firefly',
};
// What Renown buys for a player's avatar, from block 2,763,424 (`AVATAR_GOODS` in the game's `shop.ts`): a backdrop of
// its own, a frame round the face and a colour for the name. Worn through Pixtopia, never on the chain.
const AVATAR_EXTRAS: Record<string, string> = {
  'avatar-scene-snowfall': 'dialog_op_game_avatar_snowfall',
  'avatar-scene-aurora': 'dialog_op_game_avatar_aurora',
  'avatar-frame-gold': 'dialog_op_game_avatar_frame_gold',
  'avatar-frame-frost': 'dialog_op_game_avatar_frame_frost',
  'avatar-frame-ember': 'dialog_op_game_avatar_frame_ember',
  'avatar-frame-prism': 'dialog_op_game_avatar_frame_prism',
  'avatar-ink-gold': 'dialog_op_game_avatar_ink_gold',
  'avatar-ink-frost': 'dialog_op_game_avatar_ink_frost',
  'avatar-ink-rose': 'dialog_op_game_avatar_ink_rose',
  'avatar-ink-jade': 'dialog_op_game_avatar_ink_jade',
  'avatar-ink-violet': 'dialog_op_game_avatar_ink_violet',
};
// The game's lookOf checks catalogue membership as well as the slot, including earned and bought looks.
const GARAGES: Record<string, string> = {
  'garage-sky': 'dialog_op_game_look_sky_garage',
  'garage-treehouse': 'dialog_op_game_look_treehouse',
  'garage-pirate': 'dialog_op_game_look_pirate',
  'garage-cloud': 'dialog_op_game_look_cloud',
  'garage-clockwork': 'dialog_op_game_look_clockwork',
  'garage-crystal': RENOWN_LOOKS['garage-crystal'],
};
const LOOKS: Record<string, readonly string[]> = {
  flowers: ['rose', 'bluebell', 'sunflower', 'lavender', 'poppy', 'moon'],
  crystal: ['rose', 'aqua', 'violet', 'emerald', 'ember', 'aurora'],
  lanterns: ['moon', 'mint', 'rose'],
  ground: ['autumn', 'winter', 'blossom', 'dunes'],
  garage: Object.keys(GARAGES).map((id) => id.slice('garage-'.length)),
  roofs: ['red', 'blue', 'green', 'plum', 'charcoal'],
  // `storm` on each: the Storm Front's own, bought with its sky shards.
  sails: ['stripes', 'checks', 'chevrons', 'diagonals', 'halves', 'storm'],
  // `eclipse`: the Eclipse leviathan's, earned when the sky tears its wings, never bought.
  trails: ['cloud', 'rainbow', 'embers', 'frost', 'petals', 'storm', 'eclipse'],
  shots: ['ruby', 'emerald', 'sapphire', 'amethyst', 'rainbow'],
  flourish: ['confetti', 'rockets', 'lanterns', 'stars', 'rainbow'],
  houses: FRIEND_KINDS,
  crown: ['storm'],
};
// Sprites' clothes (the game's `wardrobe.ts`): fifteen coat colours, in the order the game numbers them (`ALL_COATS` in
// Pixtopia's `emblems.ts`), and what can be worn on the head, face and back, each bought with Renown or sold for PIXA.
const COATS = [
  'dialog_op_game_coat_pink',
  'dialog_op_game_coat_sky',
  'dialog_op_game_coat_mint',
  'dialog_op_game_coat_amber',
  'dialog_op_game_coat_red',
  'dialog_op_game_coat_orange',
  'dialog_op_game_coat_gold',
  'dialog_op_game_coat_green',
  'dialog_op_game_coat_teal',
  'dialog_op_game_coat_blue',
  'dialog_op_game_coat_violet',
  'dialog_op_game_coat_rose',
  'dialog_op_game_coat_white',
  'dialog_op_game_coat_black',
  'dialog_op_game_coat_brown',
];
// What's worn on the back is called Body, as the game's wardrobe calls it.
const WEAR_SLOTS: Record<string, string> = {
  head: 'dialog_op_game_wear_head',
  face: 'dialog_op_game_wear_face',
  back: 'dialog_op_game_wear_back',
};
const WEARABLES: Record<string, { slot: string; renown: boolean; name: string }> = {
  'wear-flowers': { slot: 'head', renown: true, name: 'dialog_op_game_wear_flowers' },
  'wear-bow': { slot: 'head', renown: true, name: 'dialog_op_game_wear_bow' },
  'wear-earmuffs': { slot: 'head', renown: true, name: 'dialog_op_game_wear_earmuffs' },
  'wear-ribbon': { slot: 'head', renown: true, name: 'dialog_op_game_wear_ribbon' },
  'wear-halo': { slot: 'head', renown: false, name: 'dialog_op_game_wear_halo' },
  'wear-crown': { slot: 'head', renown: false, name: 'dialog_op_game_wear_crown' },
  'wear-glasses': { slot: 'face', renown: true, name: 'dialog_op_game_wear_glasses' },
  'wear-shades': { slot: 'face', renown: true, name: 'dialog_op_game_wear_shades' },
  'wear-blush': { slot: 'face', renown: true, name: 'dialog_op_game_wear_blush' },
  'wear-stars': { slot: 'face', renown: false, name: 'dialog_op_game_wear_stars' },
  'wear-backpack': { slot: 'back', renown: true, name: 'dialog_op_game_wear_backpack' },
  'wear-cape': { slot: 'back', renown: true, name: 'dialog_op_game_wear_cape' },
  'wear-wings': { slot: 'back', renown: false, name: 'dialog_op_game_wear_wings' },
  // Season 2's own, sold until the season ends, from block 2,763,424 (the game's `shop.ts`).
  'wear-holly': { slot: 'head', renown: true, name: 'dialog_op_game_wear_holly' },
  'wear-monocle': { slot: 'face', renown: true, name: 'dialog_op_game_wear_monocle' },
  'wear-snowcape': { slot: 'back', renown: true, name: 'dialog_op_game_wear_snowcape' },
  'wear-nightcape': { slot: 'back', renown: true, name: 'dialog_op_game_wear_nightcape' },
};
// A sprite's own name, as the game takes it (`SPRITE_NAME` in its `folk.ts`), after trimming.
const SPRITE_NAME = /^[A-Za-z][A-Za-z '-]{0,10}[A-Za-z]$/;
// An emblem's parts, each an index into what the game draws (`EMBLEM` in its `rules.ts`).
// (The last mark, 46, is the Storm Front's: the game refuses it for an island whose sky shards haven't bought it.)
const EMBLEM_PARTS: Record<string, number> = { field: 12, pattern: 12, second: 12, mark: 48, ink: 12, coats: 2 };
// The Storm Front (the game's `front.ts`): its floors, and what its sky shards buy. Twenty until Beacon levels 16 to 20
// opened (block 2,388,970), twenty-five since: the game refuses a floor past twenty before that block, so a move that
// names one then does nothing.
const FRONT_FLOORS = 25;
const SHARD_ITEMS: Record<string, string> = {
  'mark-storm': 'dialog_op_game_shard_mark',
  'trails-storm': 'dialog_op_game_shard_trail',
  'sails-storm': 'dialog_op_game_shard_sails',
  // From the sky's rules (block 2,489,824): lightning round the Beacon's crystal, worn in a look slot of its own.
  'crown-storm': 'dialog_op_game_shard_crown',
};
// Which crews a trip takes (`isPick` in the game's `folk.ts`).
const CREW_PICKS = ['old', 'new'];
// A steered fight's orders, as the game reads them (`readDrops`, `readSays` in its `steer.ts`, `STEER` and `COMMAND` in
// `rules.ts`): up to 16 drops of craft, each a kind, how many and where in the field's steps; up to 8 kinds told what to
// go for (a foe's place, 0 to 255) and up to 8 told to go all out.
const MOST_DROPS = 16;
const MOST_DROPPED = 999;
const FIELD_REACH = 4 * ISLAND_SIDE * 32;
const MOST_SAYS = 8;
const MOST_FOE = 255;
const CREW_NAME = /^[A-Za-z0-9][A-Za-z0-9 '-]{1,18}[A-Za-z0-9]$/;
const BUILDS: Record<string, string> = {
  flower: 'dialog_op_game_build_flower',
  lantern: 'dialog_op_game_build_lantern',
  cottage: 'dialog_op_game_build_cottage',
  hut: 'dialog_op_game_build_hut',
  dock: 'dialog_op_game_build_dock',
  almanac: 'dialog_op_game_build_almanac',
  vault: 'dialog_op_game_build_vault',
  net: 'dialog_op_game_build_net',
  cactus: 'dialog_op_game_build_cactus',
  windmill: 'dialog_op_game_build_windmill',
  bell: 'dialog_op_game_build_bell',
  searchlight: 'dialog_op_game_build_searchlight',
  hedge: 'dialog_op_game_build_hedge',
  cannon: 'dialog_op_game_build_cannon',
  path: 'dialog_op_game_build_path',
  bench: 'dialog_op_game_build_bench',
  lamp: 'dialog_op_game_build_lamp',
  arch: 'dialog_op_game_build_arch',
  fountain: 'dialog_op_game_build_fountain',
  statue: 'dialog_op_game_build_statue',
  pavilion: 'dialog_op_game_build_pavilion',
  observatory: 'dialog_op_game_build_observatory',
  lodge: 'dialog_op_game_build_lodge',
  glasshouse: 'dialog_op_game_build_glasshouse',
};
const RAIDERS: Record<string, string> = {
  crane: 'dialog_op_game_cranes',
  kite: 'dialog_op_game_kites',
  balloon: 'dialog_op_game_balloons',
  glider: 'dialog_op_game_gliders',
  airship: 'dialog_op_game_airships',
  spark: 'dialog_op_game_sparks',
  mender: 'dialog_op_game_menders',
  cloudship: 'dialog_op_game_cloudships',
};
const TOPICS: Record<string, string> = {
  crane: 'dialog_op_game_topic_crane',
  kite: 'dialog_op_game_topic_kite',
  balloon: 'dialog_op_game_topic_balloon',
  glider: 'dialog_op_game_topic_glider',
  airship: 'dialog_op_game_topic_airship',
  spark: 'dialog_op_game_topic_spark',
  mender: 'dialog_op_game_topic_mender',
  cloudship: 'dialog_op_game_topic_cloudship',
  roots: 'dialog_op_game_topic_roots',
  tailwind: 'dialog_op_game_topic_tailwind',
};
const CAMPS = [
  'dialog_op_game_camp_driftwood',
  'dialog_op_game_camp_thistle',
  'dialog_op_game_camp_gull',
  'dialog_op_game_camp_reef',
  'dialog_op_game_camp_keep',
  'dialog_op_game_camp_mistral',
  'dialog_op_game_camp_bramble',
  'dialog_op_game_camp_wreck',
  'dialog_op_game_camp_row',
  'dialog_op_game_camp_corsair',
  // The lodge's levels 6 to 10, from block 2,388,970 where Beacon levels 16 to 20 open (`WILD_KINDS` in the game's
  // `raids.ts`): five more, the last a third keep.
  'dialog_op_game_camp_gale',
  'dialog_op_game_camp_tor',
  'dialog_op_game_camp_bellwether',
  'dialog_op_game_camp_ironclad',
  'dialog_op_game_camp_reaver',
];
// The world map's harbours, from the second season (block 2,691,424): the Lighthouse in the middle and six round it, by
// the sectors' own names (`HARBOURS` in the game's `keepers.ts`, `sectorName` in Pixtopia's `atlas.ts`), which aren't
// translated anywhere. Harbour 0 is the Lighthouse.
const HARBOUR_NAMES = ['Lantern Reach', 'Orchard Drift', 'Bellwater', 'Gull Sound', 'Windmill Banks', 'Pearl Shoals', 'Moonwake'];
const harbour = (value: unknown) => {
  const id = whole(value, 0, HARBOUR_NAMES.length - 1);
  return id === 0 ? say('dialog_op_game_lighthouse', HARBOUR_NAMES[0]) : HARBOUR_NAMES[id];
};
// Missions on foot (Pixtopia's missions/data.ts, game/missions.ts and missions/orders.ts).
const MISSIONS: Record<string, string> = {
  'meadow-camp': 'dialog_op_game_mission_meadow',
  'bramble-hollow': 'dialog_op_game_mission_bramble',
  'high-crags': 'dialog_op_game_mission_crags',
};
const MOST_SQUAD = 6;
const MISSION_TICKS = 10;
const LONGEST_PART = [1200, 1400, 1700]; // Ticks in each part of the longest mission, The high crags.
const PRINT = /^[0-9a-f]{16}$/;
const WEAPONS = {
  s: 'dialog_op_game_weapon_pea', g: 'dialog_op_game_weapon_club', m: 'dialog_op_game_weapon_flask',
  l: 'dialog_op_game_weapon_sling', f: 'dialog_op_game_weapon_pepper', o: 'dialog_op_game_weapon_mortar',
  n: 'dialog_op_game_weapon_net',
};
const PACKS = {
  '-': 'dialog_op_game_no_pack', v: 'dialog_op_game_pack_vest', b: 'dialog_op_game_pack_boots',
  c: 'dialog_op_game_pack_cloak', s: 'dialog_op_game_pack_satchel',
};
const SUPPLIES = {
  b: 'dialog_op_game_supply_bomb', p: 'dialog_op_game_supply_puff', s: 'dialog_op_game_supply_sap',
  h: 'dialog_op_game_supply_honey', d: 'dialog_op_game_supply_dew',
};
const TEAMS = { a: 'dialog_op_game_team_a', b: 'dialog_op_game_team_b' };
const KNACKS = {
  sapper: 'dialog_op_game_knack_sapper', marksman: 'dialog_op_game_knack_marksman',
  fleet: 'dialog_op_game_knack_fleet', hardy: 'dialog_op_game_knack_hardy',
  steady: 'dialog_op_game_knack_steady', quick: 'dialog_op_game_knack_quick',
};
// FIELD_GOODS and SUPPLY_GOODS in game/shop.ts. Free kit has no purchase operation.
const MISSION_GOODS: Record<string, { name: string; count: number; renown: number }> = {
  'kit-weapon-pepper': { name: WEAPONS.f, count: 1, renown: 40 },
  'kit-weapon-net': { name: WEAPONS.n, count: 1, renown: 60 },
  'kit-weapon-mortar': { name: WEAPONS.o, count: 1, renown: 100 },
  'kit-pack-cloak': { name: PACKS.c, count: 1, renown: 40 },
  'kit-pack-satchel': { name: PACKS.s, count: 1, renown: 50 },
  'supply-bomb': { name: SUPPLIES.b, count: 3, renown: 12 },
  'supply-puff': { name: SUPPLIES.p, count: 3, renown: 12 },
  'supply-sap': { name: SUPPLIES.s, count: 3, renown: 9 },
  'supply-honey': { name: SUPPLIES.h, count: 3, renown: 15 },
  'supply-dew': { name: SUPPLIES.d, count: 2, renown: 16 },
};

// The eighth engine reads earlier engines' orders too. Each order has an unpadded base-36 tick gap,
// an optional change of squad mask, and a command with exactly its own number of base-36 figures.
const checkMissionOrders = (value: unknown) => {
  const text = string(value);
  if (text.length > 5280) throw new Unreadable();
  const order = /(?:0|[1-9a-z][0-9a-z]{0,3})(?:W([0-9a-z]{1,2}))?(?:[MBPAL][0-9a-z]{4}|G[0-9a-z]{2}|H[0-9a-z]|[SD])/y;
  let who = 0;
  let count = 0;
  while (order.lastIndex < text.length) {
    count++;
    const next = order.exec(text);
    if (!next || count > 480) throw new Unreadable();
    const mask = next[1];
    if (mask !== undefined) {
      const changed = parseInt(mask, 36);
      if (changed === who || changed >= (mask.length === 1 ? 16 : 64)) throw new Unreadable();
      who = changed;
    }
  }
};

type Step = { says: string; rows?: SummaryRow[] };
const tile = (value: unknown) => whole(value, 0, ISLAND_SIDE - 1);
// A tile on the land, or with `garden: 1` on the sky garden: says which.
const placed = (v: Fields) => {
  if (v.garden === undefined) {
    tile(v.x);
    tile(v.y);
    return false;
  }
  whole(v.garden, 1, 1);
  whole(v.x, 0, MOST_GARDEN - 1);
  whole(v.y, 0, MOST_GARDEN - 1);
  return true;
};
const inGarden = () => [row('dialog_op_game_where', say('dialog_op_game_garden'))];
const camp = (value: unknown) => say(CAMPS[whole(value, 0, CAMPS.length - 1)]);
const crewName = (value: unknown) =>
  row('dialog_op_game_crew', matching(CREW_NAME, string(value).trim()));
// A harbour sortie and a war fleet share 60 berths, at most 30 for any kind (keepers.mixed).
// Each ship takes as many berths as its crew (raids.RAIDERS[kind].sprites).
const FLEET_BERTHS = 60;
const BERTHS = { crane: 1, kite: 1, balloon: 2, glider: 2, airship: 4, spark: 2, mender: 3, cloudship: 6 };
// Who goes, a row for each kind, in the game's order. At least one, and nothing else among them.
const raidersIn = (v: Fields, others: readonly string[], berthLimit?: number) => {
  Object.keys(v)
    .filter((key) => !others.includes(key))
    .forEach((kind) => oneOf(RAIDERS, kind));
  const rows: SummaryRow[] = [];
  let berths = 0;
  for (const kind of Object.keys(RAIDERS)) {
    if (!hasOwn(v, kind)) continue;
    const count = whole(v[kind]);
    if (berthLimit !== undefined) {
      const used = count * oneOf(BERTHS, kind);
      berths += used;
      if (used > berthLimit / 2 || berths > berthLimit) throw new Unreadable();
    }
    if (count > 0) rows.push(row(RAIDERS[kind], String(count)));
  }
  if (!rows.length) throw new Unreadable();
  return rows;
};
// A hunt's or raid's plan: the side it comes in from and each kind's wave.
const planIn = (v: Fields) => {
  if (v.from !== undefined && !SIDES.includes(string(v.from))) {
    throw new Unreadable();
  }
  if (v.waves !== undefined) {
    Object.entries(fields(v.waves)).forEach(([kind, wave]) => {
      oneOf(RAIDERS, kind);
      whole(wave, 1, WAVES);
    });
  }
};
// Kinds named once each, at most `MOST_SAYS` of them.
const kindsOnce = (kinds: unknown[]) => {
  if (!kinds.length || kinds.length > MOST_SAYS) throw new Unreadable();
  kinds.forEach((kind, index) => {
    oneOf(RAIDERS, kind);
    if (kinds.indexOf(kind) !== index) throw new Unreadable();
  });
  return kinds as string[];
};
const raidersNamed = (kinds: string[]) => kinds.map((kind) => say(RAIDERS[kind])).join(', ');
const studyRows = (topic: unknown) => topic === undefined ? [] : [
  row('dialog_op_game_study', say(oneOf(TOPICS, topic))),
];
const pickRows = (pick: unknown) => {
  if (pick === undefined) return [];
  if (!CREW_PICKS.includes(string(pick))) throw new Unreadable();
  return [row('dialog_op_game_crews', say(pick === 'old' ? 'dialog_op_game_pick_old' : 'dialog_op_game_pick_new'))];
};
const onIsland = (key: string) => (params: unknown): Step => {
  whole(exactly(params, ['id']).id);
  return { says: say(key) };
};
const otherHandle = (who: unknown, actor: string) => {
  if (who === actor) throw new Unreadable();
  return handle(who);
};
const toCrewMate = (key: string) => (params: unknown, actor: string): Step => ({
  says: say(key, otherHandle(exactly(params, ['account']).account, actor)),
});
const nothingMore = (key: string) => (params: unknown): Step => {
  exactly(params, []);
  return { says: say(key) };
};

// Each action's params, and who's making the move (the island's own account).
const GAME_ACTIONS: Record<string, (params: unknown, actor: string) => Step> = {
  found: (params) => {
    const v = exactly(params, [], ['look']);
    if (v.look !== undefined) whole(v.look, 0, 2);
    return { says: say('dialog_op_game_found') };
  },
  build: (params) => {
    const v = exactly(params, ['kind', 'x', 'y'], ['facing', 'garden']);
    if (v.facing !== undefined && !FACINGS.includes(string(v.facing))) {
      throw new Unreadable();
    }
    const says = say(oneOf(BUILDS, v.kind));
    if (!placed(v)) return { says };
    if (!GARDEN_KINDS.includes(v.kind as string)) throw new Unreadable();
    return { says, rows: inGarden() };
  },
  upgrade: onIsland('dialog_op_game_upgrade'),
  cancel: (params) => {
    const v = exactly(params, ['id'], ['topic']);
    whole(v.id);
    return { says: say('dialog_op_game_cancel'), rows: studyRows(v.topic) };
  },
  remove: onIsland('dialog_op_game_remove'),
  // To a tile of the land, or of the sky garden: from either.
  move: (params) => {
    const v = exactly(params, ['id', 'x', 'y'], ['garden']);
    whole(v.id);
    return {
      says: say(placed(v) ? 'dialog_op_game_move_garden' : 'dialog_op_game_move_thing'),
    };
  },
  arrange: (params) => {
    const things = list(exactly(params, ['things']).things);
    if (!things.length || things.length > MOST_PLACINGS) throw new Unreadable();
    const ids = new Set<number>();
    const tiles = new Set<string>();
    for (const thing of things) {
      const parts = list(thing);
      if (parts.length !== 3 && parts.length !== 4) throw new Unreadable();
      const [id, x, y, garden] = parts;
      const sky = placed({ x, y, garden });
      const tileKey = `${sky}/${x}/${y}`;
      const thingId = whole(id);
      if (ids.has(thingId) || tiles.has(tileKey)) throw new Unreadable();
      ids.add(thingId);
      tiles.add(tileKey);
    }
    return { says: say(things.length === 1 ? 'dialog_op_game_arrange_one' : 'dialog_op_game_arrange', String(things.length)) };
  },
  // In hourglasses, or under the sand rules in minutes (an hourglass is 60), one or the other.
  hurry: (params) => {
    const v = exactly(params, ['id'], ['hourglasses', 'minutes', 'topic']);
    whole(v.id);
    if ((v.hourglasses === undefined) === (v.minutes === undefined)) {
      throw new Unreadable();
    }
    const rows = studyRows(v.topic);
    if (v.minutes !== undefined) {
      const minutes = whole(v.minutes, 1);
      return {
        rows,
        says:
          minutes === 1
            ? say('dialog_op_game_sand_one')
            : say('dialog_op_game_sand', counted(minutes)),
      };
    }
    const count = whole(v.hourglasses, 1);
    return {
      rows,
      says:
        count === 1
          ? say('dialog_op_game_hurry_one')
          : say('dialog_op_game_hurry', String(count)),
    };
  },
  turn: (params) => {
    const v = exactly(params, ['id', 'facing']);
    whole(v.id);
    if (!FACINGS.includes(string(v.facing))) throw new Unreadable();
    return { says: say('dialog_op_game_turn') };
  },
  name: (params) => {
    const name = string(exactly(params, ['name']).name).trim();
    if (name === '') return { says: say('dialog_op_game_name_none') };
    return {
      says: say('dialog_op_game_name'),
      rows: [row('dialog_op_game_island', matching(ISLAND_NAME, name))],
    };
  },
  // A look the island wears, or '' for the slot's own. With `thing`, one thing's own over the island's: a look in a slot
  // that dresses its kind, `plain` for its own picture, or '' to wear the island's again.
  look: (params) => {
    const v = exactly(params, ['slot', 'id'], ['thing']);
    const slot = string(v.slot);
    const choices = oneOf(LOOKS, slot);
    const id = string(v.id);
    if (id !== '' && !(v.thing !== undefined && id === 'plain')) {
      if (!id.startsWith(`${slot}-`) || !(hasOwn(RENOWN_LOOKS, id) || choices.includes(id.slice(slot.length + 1)))) {
        throw new Unreadable();
      }
    }
    if (v.thing === undefined) {
      const rows = slot === 'garage' && id ? [row('dialog_op_game_look_name', say(oneOf(GARAGES, id)))] : [];
      return { says: say('dialog_op_game_look'), rows };
    }
    whole(v.thing);
    if (!THING_SLOTS.includes(slot)) throw new Unreadable();
    return { says: say('dialog_op_game_look_thing') };
  },
  'sprite.rest': (params) => {
    const v = exactly(params, ['id', 'rest']);
    whole(v.id);
    return {
      says: say(
        whole(v.rest, 0, 1) === 1
          ? 'dialog_op_game_sprite_rest'
          : 'dialog_op_game_sprite_back',
      ),
    };
  },
  'sprite.swap': (params) => {
    const v = exactly(params, ['a', 'b']);
    if (whole(v.a) === whole(v.b)) throw new Unreadable();
    return { says: say('dialog_op_game_sprite_swap') };
  },
  'sprite.kind': (params) => {
    const v = exactly(params, ['id', 'kind']);
    whole(v.id);
    const kind = string(v.kind);
    if (kind !== '' && !FRIEND_KINDS.includes(kind)) throw new Unreadable();
    return { says: say('dialog_op_game_sprite_kind') };
  },
  // A coat colour of their own (-1 for the one chance or the emblem gives), and what's worn on the head, face and back,
  // '' for nothing. Something always changes: a dress that changes nothing is never sent.
  'sprite.dress': (params) => {
    const v = exactly(params, ['id'], ['coat', ...Object.keys(WEAR_SLOTS)]);
    whole(v.id);
    const rows: SummaryRow[] = [];
    if (v.coat !== undefined) {
      const coat = whole(v.coat, -1, COATS.length - 1);
      rows.push(row('dialog_op_game_coat', say(coat < 0 ? 'dialog_op_game_coat_chance' : COATS[coat])));
    }
    Object.entries(WEAR_SLOTS).forEach(([slot, label]) => {
      if (v[slot] === undefined) return;
      const id = string(v[slot]);
      if (id === '') {
        rows.push(row(label, say('dialog_op_game_wear_nothing')));
        return;
      }
      const wearable = oneOf(WEARABLES, id);
      if (wearable.slot !== slot) throw new Unreadable();
      rows.push(row(label, say(wearable.name)));
    });
    if (!rows.length) throw new Unreadable();
    return { says: say('dialog_op_game_sprite_dress'), rows };
  },
  // A friend's quest taken, or '' to drop the one taken.
  quest: (params) => {
    const friend = string(exactly(params, ['friend']).friend);
    if (friend === '') return { says: say('dialog_op_game_quest_drop') };
    return {
      says: say('dialog_op_game_quest'),
      rows: [row('dialog_op_game_friend', oneOf(FRIEND_NAMES, friend))],
    };
  },
  // Renown's things to do: what bites, what a cloud holds and which seed comes, the block decides.
  fish: nothingMore('dialog_op_game_fish'),
  find: (params) => {
    whole(exactly(params, ['n']).n, 0, FINDS - 1);
    return { says: say('dialog_op_game_find') };
  },
  // Someone else's flowers: never your own.
  water: (params, actor) => {
    const neighbour = account(exactly(params, ['account']).account);
    if (neighbour === actor) throw new Unreadable();
    return { says: say('dialog_op_game_water', handle(neighbour)) };
  },
  chart: nothingMore('dialog_op_game_chart'),
  cloud: (params) => {
    whole(exactly(params, ['pick']).pick, 0, CLOUD_CHOICES - 1);
    return { says: say('dialog_op_game_cloud') };
  },
  'seed.catch': nothingMore('dialog_op_game_seed_catch'),
  'seed.plant': (params) => {
    const pot = hasOwn(fields(params), 'pot');
    const v = pot ? exactly(params, ['kind', 'pot']) : exactly(params, ['kind', 'x', 'y'], ['garden']);
    const seed = row('dialog_op_game_seed', say(oneOf(SKY_PLANTS, v.kind)));
    if (pot) {
      whole(v.pot, 1, 1);
      return { says: say('dialog_op_game_seed_pot'), rows: [seed] };
    }
    return {
      says: say('dialog_op_game_seed_plant'),
      rows: placed(v) ? [seed, ...inGarden()] : [seed],
    };
  },
  'plant.remove': onIsland('dialog_op_game_plant_remove'),
  'plant.pick': onIsland('dialog_op_game_plant_pick'),
  // What Renown alone buys: the sky garden a size bigger, something for sprites to wear, something for the avatar, or a
  // look.
  'renown.buy': (params) => {
    const { item } = exactly(params, ['item']);
    if (item === 'garden') return { says: say('dialog_op_game_renown_garden') };
    if (typeof item === 'string' && hasOwn(MISSION_GOODS, item)) {
      const { name, count, renown } = MISSION_GOODS[item];
      return {
        says: say('dialog_op_game_buy_mission', String(renown)),
        rows: [row('dialog_op_game_item', count === 1 ? say(name) : `${say(name)} × ${count}`)],
      };
    }
    if (typeof item === 'string' && hasOwn(AVATAR_EXTRAS, item)) {
      return {
        says: say('dialog_op_game_renown_avatar'),
        rows: [row('dialog_op_game_item', say(AVATAR_EXTRAS[item]))],
      };
    }
    if (typeof item === 'string' && hasOwn(WEARABLES, item)) {
      if (!WEARABLES[item].renown) throw new Unreadable();
      return {
        says: say('dialog_op_game_renown_wear'),
        rows: [row('dialog_op_game_item', say(WEARABLES[item].name))],
      };
    }
    return {
      says: say('dialog_op_game_renown_look'),
      rows: [row('dialog_op_game_look_name', say(oneOf(RENOWN_LOOKS, item)))],
    };
  },
  train: (params) => {
    const v = exactly(params, ['dock', 'kind', 'count']);
    whole(v.dock);
    return {
      says: say('dialog_op_game_train'),
      rows: [
        row(oneOf(RAIDERS, v.kind), String(whole(v.count, 1, MOST_TRAINED))),
      ],
    };
  },
  research: (params) => ({
    says: say(
      'dialog_op_game_research',
      say(oneOf(TOPICS, exactly(params, ['topic']).topic)),
    ),
  }),
  // A raid on a camp or a person, or with `spar` a spar with a person: a raid where nothing is won or lost.
  raid: (params, actor) => {
    const plan = ['target', 'spar', 'from', 'waves', 'pick'];
    const v = fields(params);
    const rows = raidersIn(v, plan);
    planIn(v);
    rows.push(...pickRows(v.pick));
    const spar = v.spar === undefined ? 0 : whole(v.spar, 1, 1);
    if (spar && typeof v.target !== 'string') throw new Unreadable();
    const target =
      typeof v.target === 'string' ? otherHandle(v.target, actor) : camp(v.target);
    return { says: say(spar ? 'dialog_op_game_spar' : 'dialog_op_game_raid', target), rows };
  },
  // A raid on a floor of the Storm Front: who goes and the plan, as a raid on a camp has them. Nothing is spent or lost.
  front: (params) => {
    const v = fields(params);
    const rows = raidersIn(v, ['floor', 'from', 'waves', 'pick']);
    planIn(v);
    rows.push(...pickRows(v.pick));
    return { says: say('dialog_op_game_front', String(whole(v.floor, 1, FRONT_FLOORS))), rows };
  },
  // What the Storm Front's sky shards buy: a look for the craft, or the emblem's storm mark.
  'front.buy': (params) => ({
    says: say('dialog_op_game_front_buy'),
    rows: [row('dialog_op_game_item', say(oneOf(SHARD_ITEMS, exactly(params, ['item']).item)))],
  }),
  // The day's beasts in your own sky, with `great` the crew's great beast of the week, or with `world` a strike on the
  // Eclipse leviathan, the whole sky's.
  hunt: (params) => {
    const v = fields(params);
    const rows = raidersIn(v, ['great', 'world', 'from', 'waves', 'pick']);
    planIn(v);
    rows.push(...pickRows(v.pick));
    const great = v.great === undefined ? 0 : whole(v.great, 0, 1);
    const world = v.world === undefined ? 0 : whole(v.world, 0, 1);
    if (great && world) throw new Unreadable();
    return {
      says: say(world ? 'dialog_op_game_hunt_world' : great ? 'dialog_op_game_hunt_great' : 'dialog_op_game_hunt'),
      rows,
    };
  },
  // A Beacon lit against the Eclipse leviathan: one, three or eight hours of the island's own glow, once a day.
  'beacon.light': (params) => {
    const hours = exactly(params, ['hours']).hours;
    if (hours !== 1 && hours !== 3 && hours !== 8) throw new Unreadable();
    return { says: say('dialog_op_game_beacon_light', String(hours)) };
  },
  // An order in a fight its raider steers: craft in, everyone home, the plan they were sent with, or crews of rank told
  // what to go for or to go all out.
  fight: (params) => {
    const v = exactly(params, ['trip'], ['drops', 'home', 'plan', 'aim', 'ace']);
    whole(v.trip);
    const home = v.home === undefined ? 0 : whole(v.home, 1, 1);
    const byPlan = v.plan === undefined ? 0 : whole(v.plan, 1, 1);
    const sent: Record<string, number> = {};
    if (v.drops !== undefined) {
      const drops = list(v.drops);
      if (!drops.length || drops.length > MOST_DROPS) throw new Unreadable();
      drops.forEach((drop) => {
        if (list(drop).length !== 4) throw new Unreadable();
        const [kind, count, x, y] = list(drop);
        oneOf(RAIDERS, kind);
        const many = whole(count, 1, MOST_DROPPED);
        whole(x, -FIELD_REACH, FIELD_REACH);
        whole(y, -FIELD_REACH, FIELD_REACH);
        sent[kind as string] = (sent[kind as string] ?? 0) + many;
      });
    }
    const aims =
      v.aim === undefined
        ? []
        : kindsOnce(
            list(v.aim).map((entry) => {
              const parts = list(entry);
              if (parts.length !== 2) throw new Unreadable();
              whole(parts[1], 0, MOST_FOE);
              return parts[0];
            }),
          );
    const aces = v.ace === undefined ? [] : kindsOnce(list(v.ace));
    // Menders tend the hurt and cranes are decoys, whatever their rank.
    if (aims.includes('mender') || aces.includes('crane')) throw new Unreadable();
    const told = [
      ...(aims.length ? [row('dialog_op_game_fight_aim', raidersNamed(aims))] : []),
      ...(aces.length ? [row('dialog_op_game_fight_ace', raidersNamed(aces))] : []),
    ];
    if (home) {
      if (v.drops !== undefined || byPlan || told.length) throw new Unreadable();
      return { says: say('dialog_op_game_fight_home') };
    }
    if (byPlan) {
      if (v.drops !== undefined || told.length) throw new Unreadable();
      return { says: say('dialog_op_game_fight_plan') };
    }
    const rows = Object.keys(RAIDERS)
      .filter((kind) => hasOwn(sent, kind))
      .map((kind) => row(RAIDERS[kind], counted(sent[kind])));
    if (rows.length) return { says: say('dialog_op_game_fight_drops'), rows: [...rows, ...told] };
    if (told.length) return { says: say('dialog_op_game_fight_orders'), rows: told };
    throw new Unreadable();
  },
  emblem: (params) => {
    const v = exactly(params, Object.keys(EMBLEM_PARTS));
    Object.entries(EMBLEM_PARTS).forEach(([part, count]) => whole(v[part], 0, count - 1));
    return { says: say('dialog_op_game_emblem') };
  },
  // The game trims a sprite's name before it reads it, so the name shown is the one it keeps.
  'sprite.name': (params) => {
    const v = exactly(params, ['id', 'name']);
    whole(v.id);
    const name = string(v.name).trim();
    if (name === '') return { says: say('dialog_op_game_sprite_unname') };
    return {
      says: say('dialog_op_game_sprite_name'),
      rows: [row('dialog_op_game_sprite', matching(SPRITE_NAME, name))],
    };
  },
  scout: (params) => {
    const v = exactly(params, ['target'], ['pick']);
    return { says: say('dialog_op_game_scout', camp(v.target)), rows: pickRows(v.pick) };
  },
  help: (params, actor) => {
    const v = fields(params);
    const rows = [...raidersIn(v, ['target', 'pick']), ...pickRows(v.pick)];
    return { says: say('dialog_op_game_help', otherHandle(v.target, actor)), rows };
  },
  recall: (params) => {
    whole(exactly(params, ['trip']).trip, 1);
    return { says: say('dialog_op_game_recall') };
  },
  // Ships sent to a harbour of the world map: to stand watch there, or with `raid: 1` to go in with the next tide. Who goes,
  // and which crews, as a raid has them (a kind none are sent of has no row).
  keep: (params) => {
    const v = fields(params);
    const rows = [...raidersIn(v, ['harbour', 'raid', 'pick'], FLEET_BERTHS), ...pickRows(v.pick)];
    const place = harbour(v.harbour);
    const raid = v.raid === undefined ? 0 : whole(v.raid, 1, 1);
    return { says: say(raid ? 'dialog_op_game_keep_raid' : 'dialog_op_game_keep_watch', place), rows };
  },
  'sprite.knack': (params) => {
    const v = exactly(params, ['id', 'knack']);
    return {
      says: say('dialog_op_game_sprite_knack', String(whole(v.id, 1))),
      rows: [row('dialog_op_game_knack', say(oneOf(KNACKS, v.knack)))],
    };
  },
  'sprite.mend': (params) => ({
    says: say('dialog_op_game_sprite_mend', String(whole(exactly(params, ['id']).id, 1))),
  }),
  'mission.start': (params) => {
    const v = exactly(params, ['mission', 'squad'], ['roles', 'packs', 'teams', 'supplies']);
    const mission = say(oneOf(MISSIONS, v.mission));
    const squad = list(v.squad);
    if (!squad.length || squad.length > MOST_SQUAD) throw new Unreadable();
    const ids = squad.map((id) => whole(id, 1));
    if (new Set(ids).size !== ids.length) throw new Unreadable();
    const rows = [
      row('dialog_op_game_mission', mission),
      row('dialog_op_game_squad', say(ids.length === 1 ? 'dialog_op_game_sprites_one' : 'dialog_op_game_sprites', String(ids.length))),
    ];
    const assignmentLetters = (value: unknown, defaultLetter: string) => {
      if (value === undefined) return defaultLetter.repeat(ids.length);
      const letters = string(value);
      if (letters.length !== ids.length) throw new Unreadable();
      return letters;
    };
    const roles = assignmentLetters(v.roles, 's');
    const packs = assignmentLetters(v.packs, '-');
    const teams = assignmentLetters(v.teams, 'a');
    for (const [letter, most] of Object.entries({ g: 1, m: 1, l: 2, f: 2, o: 2, n: 2 })) {
      if ([...roles].filter((role) => role === letter).length > most) throw new Unreadable();
    }
    // The game splits a squad only when both teams are present.
    const split = teams.includes('a') && teams.includes('b');
    ids.forEach((id, index) => {
      const weapon = say(oneOf(WEAPONS, roles[index]));
      const pack = oneOf(PACKS, packs[index]);
      const team = oneOf(TEAMS, teams[index]);
      const kit = [weapon];
      if (v.packs !== undefined) kit.push(say(pack));
      if (split) kit.push(say(team));
      rows.push({ label: say('dialog_op_game_squad_member', String(id)), value: kit.join(', ') });
    });
    if (v.supplies !== undefined) {
      const supplies = string(v.supplies);
      if (supplies.length > 4) throw new Unreadable();
      const names = [...supplies].map((letter) => say(oneOf(SUPPLIES, letter)));
      for (const letter of new Set(supplies)) {
        if ([...supplies].filter((one) => one === letter).length > 2) throw new Unreadable();
      }
      if (names.length) rows.push(row('dialog_op_game_supplies', names.join(', ')));
    }
    return { says: say('dialog_op_game_mission_start'), rows };
  },
  // A part of the mission under way handed in: the game plays its orders again from the block's seed and keeps what that
  // comes to. With `stop: 1` the mission ends there.
  'mission.hand': (params) => {
    const v = exactly(params, ['phase', 'ticks', 'orders'], ['print', 'stop']);
    const phase = whole(v.phase, 0, LONGEST_PART.length - 1);
    const part = String(phase + 1);
    const ticks = whole(v.ticks, 0, LONGEST_PART[phase]);
    checkMissionOrders(v.orders);
    if (v.print !== undefined) matching(PRINT, v.print);
    const stop = v.stop === undefined ? 0 : whole(v.stop, 1, 1);
    const seconds = Math.floor(ticks / MISSION_TICKS);
    const played = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
    return {
      says: say(stop ? 'dialog_op_game_mission_end' : 'dialog_op_game_mission_hand', part),
      rows: [row('dialog_op_game_played', played)],
    };
  },
  'crew.found': (params) => ({
    says: say('dialog_op_game_crew_found'),
    rows: [crewName(exactly(params, ['name']).name)],
  }),
  'crew.officer': (params, actor) => {
    const v = exactly(params, ['account'], ['off']);
    const off = v.off === undefined ? 0 : whole(v.off, 1, 1);
    return {
      says: say(off ? 'dialog_op_game_crew_officer_off' : 'dialog_op_game_crew_officer'),
      rows: [row('dialog_account', otherHandle(v.account, actor))],
    };
  },
  'crew.war': (params) => ({
    says: say('dialog_op_game_crew_war'),
    rows: [crewName(exactly(params, ['crew']).crew)],
  }),
  'crew.peace': (params) => {
    const v = exactly(params, [], ['off']);
    const off = v.off === undefined ? 0 : whole(v.off, 1, 1);
    return { says: say(off ? 'dialog_op_game_crew_peace_off' : 'dialog_op_game_crew_peace') };
  },
  'crew.fleet': (params) => {
    const v = fields(params);
    return {
      says: say('dialog_op_game_crew_fleet'),
      rows: [...raidersIn(v, ['pick'], FLEET_BERTHS), ...pickRows(v.pick)],
    };
  },
  'crew.invite': toCrewMate('dialog_op_game_crew_invite'),
  'crew.join': (params) => ({
    says: say('dialog_op_game_crew_join'),
    rows: [crewName(exactly(params, ['crew']).crew)],
  }),
  'crew.leave': (params) => {
    exactly(params, []);
    return { says: say('dialog_op_game_crew_leave') };
  },
  'crew.remove': toCrewMate('dialog_op_game_crew_remove'),
  'crew.hand': toCrewMate('dialog_op_game_crew_hand'),
  'crew.give': (params) => ({
    says: say(
      'dialog_op_game_crew_give',
      counted(whole(exactly(params, ['glow']).glow, 1)),
    ),
  }),
  'crew.banner': (params) => {
    const v = exactly(params, ['colour', 'mark']);
    whole(v.colour, 0, BANNER.colours - 1);
    whole(v.mark, 0, BANNER.marks - 1);
    return { says: say('dialog_op_game_crew_banner') };
  },
  // A crew's founder changing its name (from block 2,340,970, 24 November 2026): a name as a new crew's is.
  'crew.name': (params) => ({
    says: say('dialog_op_game_crew_name'),
    rows: [crewName(exactly(params, ['name']).name)],
  }),
};

// A crew-mate calling the rest of their crew in Pixholm, for help or to the great hunt: not a move, and nothing in
// the game reads it (`pixtopia.crew`, Pixtopia's `src/lib/pixholm/crew-call.ts`). Exactly ["call", {"to": …}].
const CREW_CALL_ID = 'pixtopia.crew';
const CREW_CALLS: Record<string, string> = {
  help: 'dialog_op_game_call_help',
  hunt: 'dialog_op_game_call_hunt',
};
const crewCall = (actor: string, payload: unknown): Described => {
  const call = list(payload);
  if (call.length !== 2 || call[0] !== 'call') throw new Unreadable();
  const { to } = exactly(call[1], ['to']);
  return {
    actor,
    title: say(oneOf(CREW_CALLS, to)),
    rows: [row('dialog_op_game', say('dialog_op_game_pixholm'))],
  };
};

// Pixtopia's world map (world-map/place.ts). Its reader can discard or round parts of a tag;
// for signing, every field must already be in the form the map keeps.
const PLACE_ID = 'pixtopia.place';
const placeName = (value: unknown) => {
  const name = string(value);
  const visible = clean(name);
  if (!visible || name.length > 80 || name.trim() !== name || /[\u0000-\u001f]/.test(name)) {
    throw new Unreadable();
  }
  return visible;
};
const degrees = (value: unknown, limit: number) => {
  if (typeof value !== 'number' || Math.abs(value) > limit || Math.round(value * 100) / 100 !== value) {
    throw new Unreadable();
  }
  return value;
};
const mapPlace = (place: unknown) => {
  if (place === null) return say('dialog_op_place_off');
  const v = exactly(place, ['name', 'country'], ['town', 'region', 'geonames', 'wikidata', 'osm', 'google', 'lat', 'lng']);
  const name = placeName(v.name);
  const country = matching(/^[A-Z]{2}$/, v.country);
  const coordinates = v.lat === undefined && v.lng === undefined
    ? ''
    : `${degrees(v.lat, 90)}, ${degrees(v.lng, 180)}`;
  const city = v.geonames === undefined ? undefined : whole(v.geonames, 1, 9999999999);
  const landmark = v.wikidata !== undefined || v.osm !== undefined;
  if (
    (landmark && (v.region !== undefined || v.google !== undefined)) ||
    (!landmark && v.town !== undefined) ||
    (v.wikidata !== undefined && v.osm !== undefined)
  ) {
    throw new Unreadable();
  }
  const beside = landmark ? v.town : v.region;
  const names = [name];
  if (beside !== undefined) names.push(placeName(beside));
  names.push(country);
  let kind = city ? 'dialog_op_place_town' : 'dialog_op_place_country';
  let id = city ? String(city) : '';
  if (landmark) {
    kind = 'dialog_op_place_landmark';
    id = v.wikidata === undefined
      ? matching(/^[NWR][1-9][0-9]{0,18}$/, v.osm)
      : matching(/^Q[1-9][0-9]{0,9}$/, v.wikidata);
  } else if (v.google !== undefined) {
    // The tag names the town or country where the Google place stands. Its ID identifies the place itself.
    kind = 'dialog_op_place_google';
    id = matching(/^[A-Za-z0-9_-]{10,120}$/, v.google);
  }
  return [say(kind), names.join(', '), id, coordinates].filter(Boolean).join(' · ');
};

const mapPins = (actor: string, json: unknown): Described => {
  if (string(json).length > 7600) throw new Unreadable();
  const v = fields(canonical(json));
  const pins = hasOwn(v, 'pins') ? list(exactly(v, ['pins']).pins) : [v];
  if (!pins.length || pins.length > 40) throw new Unreadable();
  const seen = new Set<string>();
  const rows = pins.map((pin) => {
    const { posts, place } = exactly(pin, ['posts', 'place']);
    const pieces = list(posts);
    if (!pieces.length || pieces.length > 40) throw new Unreadable();
    for (const piece of pieces) {
      const permlink = matching(/^[a-z0-9-]{1,255}$/, piece);
      if (seen.has(permlink)) throw new Unreadable();
      seen.add(permlink);
    }
    const label = say(pieces.length === 1 ? 'dialog_op_place_piece' : 'dialog_op_place_pieces', String(pieces.length));
    return { label, value: mapPlace(place) };
  });
  if (seen.size > 200) throw new Unreadable();
  return { actor, title: say('dialog_op_place_update'), rows };
};

// Pixfield, Pixtopia's football manager. A match day is everything a manager did since the last one, sent from their own
// account (`pixtopia.field`, Pixtopia's `src/lib/pixfield/career/field-move.ts`), up to five messages in one transaction
// when it's long. Read as the game writes it and no further: the dialog can't see the career, so it counts what was done,
// never whether it'll work. Every check here is one the game makes of an order before it's ever recorded
// (`apply` in its `career/advance.ts`, `market.ts`, `ground-look.ts`, the match's `engine.ts`).
const FIELD_ID = 'pixtopia.field';
const FIELD_BYTES = 8192;
const FIELD_PARTS = 5;
const FIELD_CAREER = /^[0-9a-f]{12}$/;
const FIELD_PRINT = /^[0-9a-f]{16}$/;
// The clubs, by their ids, with their names, which aren't translated anywhere (`CLUB` in the game's `data/clubs.ts`).
const FIELD_CLUBS: Record<string, string> = {
  'pixtopia-city': 'Pixtopia City',
  'pixholm-rovers': 'Pixholm Rovers',
  'pixby-town': 'Pixby Town',
  'real-caldera': 'Real Caldera',
  'estrella-marina': 'Estrella Marina',
  'kilnbridge-united': 'Kilnbridge United',
  frostvik: 'Frostvik',
  'atletico-monteverde': 'Atlético Monteverde',
  'red-canyon': 'Red Canyon',
  'baobab-stars': 'Baobab Stars',
  'lotus-lake': 'Lotus Lake',
  'deportivo-terraza': 'Deportivo Terraza',
  'saltmarsh-wanderers': 'Saltmarsh Wanderers',
  'quarry-bank': 'Quarry Bank',
  hanamori: 'Hanamori',
  'skyline-athletic': 'Skyline Athletic',
  'bosque-viejo': 'Bosque Viejo',
  rookhold: 'Rookhold',
  molenveld: 'Molenveld',
  'salar-blanco': 'Salar Blanco',
};
const FIELD_CLUB_IDS = Object.keys(FIELD_CLUBS).join('|');
// A match: its day, its competition and the two clubs (`fixture` in the game's `career/calendar.ts`).
const FIELD_FIXTURE = new RegExp(`^[0-9]{1,5}-(?:first|second|cup|friendly)-(?:${FIELD_CLUB_IDS})-(?:${FIELD_CLUB_IDS})$`);
const FIELD_DEAL = /^[0-9]{1,6}-[0-9]{1,6}$/;
const FIELD_MESSAGE = /^[0-9]{1,6}\.[0-9]{1,6}$/;
// Where each role can be played (`ROLES` in the game's `data/tactics.ts`); slot 0 is the keeper and nobody else is.
const FIELD_ROLES: Record<string, string[]> = {
  keeper: ['GK'],
  'sweeper-keeper': ['GK'],
  'full-back': ['RB', 'LB'],
  'wing-back': ['RB', 'LB', 'RM', 'LM'],
  'inverted-back': ['RB', 'LB'],
  stopper: ['CB'],
  cover: ['CB'],
  'ball-player': ['CB'],
  anchor: ['DM', 'CM'],
  'deep-playmaker': ['DM', 'CM'],
  'ball-winner': ['DM', 'CM'],
  'box-to-box': ['CM'],
  playmaker: ['CM', 'AM'],
  'half-space': ['CM', 'AM'],
  'wide-midfielder': ['RM', 'LM'],
  winger: ['RW', 'LW', 'RM', 'LM'],
  'inside-forward': ['RW', 'LW'],
  ten: ['AM'],
  'shadow-striker': ['AM'],
  poacher: ['ST'],
  target: ['ST'],
  'false-nine': ['ST'],
  'pressing-forward': ['ST'],
};
// The shapes a team takes with the ball and without it (`WITH_SHAPES`, `WITHOUT_SHAPES` there).
const FIELD_WITH = ['4-3-3', '4-2-3-1', '4-4-2', '3-5-2', '3-4-3', '4-1-4-1', '3-2-5', '2-3-5', '4-3-1-2', '5-3-2'];
const FIELD_WITHOUT = ['4-4-2', '4-4-1-1', '4-1-4-1', '4-3-3', '4-2-3-1', '4-5-1', '5-3-2', '5-4-1', '3-4-3'];
const FIELD_DIALS = ['mentality', 'passing', 'tempo', 'width', 'press', 'line'];
const FIELD_FOCUS = ['finishing', 'passing', 'defending', 'physical', 'mind', 'keeping', 'set-pieces'];
const FIELD_STATUS = ['star', 'regular', 'rotation', 'prospect'];
const FIELD_BUILDINGS = ['ground', 'training', 'academy', 'medical', 'shop', 'analysis'];
const FIELD_MOWS = ['stripes', 'bands', 'checks', 'rings', 'diamonds', 'plain'];
const FIELD_FLAGS = ['flags', 'bunting', 'none'];
const FIELD_SEATS = 8;
const FIELD_STAND = 18;
const FIELD_TONES = ['calm', 'demand', 'praise', 'fire'];
const FIELD_ELEVEN = 11;
const FIELD_BENCH = 7;
const FIELD_INTAKE = 20;

const oneIn = (choices: readonly string[], value: unknown) => {
  if (typeof value !== 'string' || !choices.includes(value)) throw new Unreadable();
  return value;
};
const fieldClub = (value: unknown) => oneOf(FIELD_CLUBS, value);
const fieldMoney = (value: unknown, min = 0) => whole(value, min);
const distinct = (ids: string[]) => {
  if (new Set(ids).size !== ids.length) throw new Unreadable();
  return ids;
};
const spot = (value: unknown) => {
  const v = exactly(value, ['up', 'across']);
  for (const at of [v.up, v.across]) {
    if (typeof at !== 'number' || !Number.isFinite(at) || at < 0 || at > 1) throw new Unreadable();
  }
};
const teamPlan = (value: unknown) => {
  const v = exactly(value, FIELD_DIALS);
  FIELD_DIALS.forEach((dial) => whole(v[dial], -2, 2));
};
const tactic = (value: unknown) => {
  const v = exactly(value, ['withShape', 'withoutShape', 'slots', 'plan'], ['captain', 'penalties', 'freeKicks', 'corners']);
  oneIn(FIELD_WITH, v.withShape);
  oneIn(FIELD_WITHOUT, v.withoutShape);
  const slots = list(v.slots);
  if (slots.length !== FIELD_ELEVEN) throw new Unreadable();
  slots.forEach((slot, index) => {
    const s = exactly(slot, ['position', 'role', 'with', 'without']);
    const position = string(s.position);
    if ((position === 'GK') !== (index === 0) || !oneOf(FIELD_ROLES, s.role).includes(position)) {
      throw new Unreadable();
    }
    spot(s.with);
    spot(s.without);
  });
  teamPlan(v.plan);
  ['captain', 'penalties', 'freeKicks', 'corners'].forEach((who) => {
    if (v[who] !== undefined) account(v[who]);
  });
};
// A stand's name as the game keeps it: letters, figures, spaces, apostrophes, hyphens and full stops, tidied
// (`standName` in its `ground-look.ts`).
const standName = (value: unknown) => {
  const name = string(value);
  const tidy = name
    .replace(/[^\p{L}\p{N} '’.-]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, FIELD_STAND)
    .trim();
  if (tidy !== name) throw new Unreadable();
};
const groundLook = (value: unknown) => {
  const v = exactly(value, [], ['mow', 'seats', 'flags', 'stand']);
  if (!Object.keys(v).length) throw new Unreadable();
  if (v.mow !== undefined) oneIn(FIELD_MOWS, v.mow);
  if (v.seats !== undefined) whole(v.seats, 0, FIELD_SEATS - 1);
  if (v.flags !== undefined) oneIn(FIELD_FLAGS, v.flags);
  if (v.stand !== undefined) standName(v.stand);
};
const contract = (v: Fields) => {
  fieldMoney(v.wage, 1);
  whole(v.years, 1, 5);
  oneIn(FIELD_STATUS, v.status);
};
// A club's kits and crest, whole (`readDress` in the game's `dress-read.ts`): colours from a palette of 24, the twelve
// patterns the clubs' own kits use, and a crest of one's own by its outline, field and emblem, or the club's own (null).
const DRESS_COLOURS = 24;
const DRESS_PATTERNS = ['plain', 'sleeves', 'stripes', 'pinstripes', 'hoops', 'halves', 'quarters', 'sash', 'band', 'centre', 'chevron', 'prism'];
const CREST_PARTS = { shape: 8, split: 7, emblem: 24 };
const colour = (value: unknown) => whole(value, 0, DRESS_COLOURS - 1);
const kit = (value: unknown) => {
  const v = exactly(value, ['shirt', 'second', 'pattern', 'shorts', 'socks']);
  ['shirt', 'second', 'shorts', 'socks'].forEach((part) => colour(v[part]));
  oneIn(DRESS_PATTERNS, v.pattern);
};
const crest = (value: unknown) => {
  const v = exactly(value, ['shape', 'split', 'emblem', 'field', 'second', 'mark', 'rim']);
  whole(v.shape, 0, CREST_PARTS.shape - 1);
  whole(v.split, 0, CREST_PARTS.split - 1);
  whole(v.emblem, 0, CREST_PARTS.emblem - 1);
  ['field', 'second', 'mark', 'rim'].forEach((part) => colour(v[part]));
};
// Whether it's a dress of their own (true) or the club's own again (null).
const clubDress = (value: unknown) => {
  if (value === null) return false;
  const v = exactly(value, ['home', 'away', 'keeper', 'crest']);
  kit(v.home);
  kit(v.away);
  colour(v.keeper);
  if (v.crest !== null) crest(v.crest);
  return true;
};

// A training session a manager played by hand (`readPresses` in the game's `drills.ts`): one press a go, when and where, in
// whole numbers, or null for a go let by. What it came to is never said: the game marks the presses itself.
const FIELD_GOES: Record<string, number> = { shooting: 5, passing: 5, dribbling: 8, defending: 5, keeping: 5, fitness: 5 };
const FIELD_SAYS = ['praise', 'push', 'reassure'];
const drill = (v: Fields) => {
  account(v.player);
  const goes = oneOf(FIELD_GOES, v.drill);
  const presses = list(v.presses);
  if (presses.length > goes) throw new Unreadable();
  presses.forEach((press) => {
    if (press === null) return;
    const p = list(press);
    if (p.length !== 3) throw new Unreadable();
    whole(p[0], 0, 6000);
    whole(p[1], -1200, 1200);
    whole(p[2], -1200, 1200);
  });
};

// Which rules a career is played by goes up as the game grows, and says nothing a person needs to weigh: any later one is read.
const MOST_WAYS = 999;

// What a manager says goes on in their buildings (`WAYS` and `JOBS` in the game's `career/way-ids.ts`): at levels 3 and 5 each goes
// one of two ways and gives up the other, and once a week its people are told what to work on. The training ground's work is the
// week's training, which is an order of its own.
const FIELD_WAYS: Record<string, string[]> = {
  ground: ['end', 'family', 'roof', 'boxes'],
  training: ['gym', 'hall', 'science', 'coaches'],
  academy: ['house', 'network', 'reserves', 'window'],
  medical: ['rehab', 'strap', 'wing', 'clinic'],
  shop: ['store', 'corner', 'names', 'world'],
  analysis: ['film', 'desk', 'bench', 'dossier'],
};
const FIELD_JOBS: Record<string, string[]> = {
  ground: ['t7', 't9', 't11', 't13', 't16'],
  academy: ['any', 'keepers', 'defenders', 'midfielders', 'forwards'],
  medical: ['legs', 'injured', 'checks'],
  shop: ['shirts', 'scarves', 'children'],
  analysis: ['rival', 'us', 'market'],
};
/** Whose way it is, and which. */
const buildingWay = (value: unknown) => {
  const way = string(value);
  const building = Object.keys(FIELD_WAYS).find((what) => FIELD_WAYS[what].includes(way));
  if (!building) throw new Unreadable();
  return { building, way };
};
const buildingJob = (v: Fields) => oneIn(oneOf(FIELD_JOBS, v.what), v.job);
// Something that came up at the club, by the day it did and what it was, and which of its answers is given.
const FIELD_EVENT = /^[0-9]{1,6}\.[a-z-]{2,20}$/;
const eventAnswer = (v: Fields) => {
  matching(FIELD_EVENT, v.event);
  return oneIn(['a', 'b', 'c'], v.say);
};

// What each order says, in the order the dialog lists them, and how its fields are read.
const FIELD_ORDERS: Record<string, { says: string; read: (v: Fields) => void; keys: string[]; optional?: string[] }> = {
  tactic: { says: 'dialog_op_field_tactic', keys: ['tactic'], read: (v) => tactic(v.tactic) },
  pick: {
    says: 'dialog_op_field_pick',
    keys: ['eleven', 'bench'],
    read: (v) => {
      const eleven = list(v.eleven);
      const bench = list(v.bench);
      if (eleven.length !== FIELD_ELEVEN || bench.length > FIELD_BENCH) throw new Unreadable();
      distinct([...eleven.filter((id) => id !== null), ...bench].map(account));
    },
  },
  'auto-pick': { says: 'dialog_op_field_auto_pick', keys: [], read: () => undefined },
  training: {
    says: 'dialog_op_field_training',
    keys: ['focus', 'load'],
    read: (v) => {
      if (v.focus !== 'balanced') oneIn(FIELD_FOCUS, v.focus);
      oneIn(['light', 'normal', 'hard'], v.load);
    },
  },
  focus: {
    says: 'dialog_op_field_focus',
    keys: ['player', 'focus'],
    read: (v) => {
      account(v.player);
      if (v.focus !== null) oneIn(FIELD_FOCUS, v.focus);
    },
  },
  number: {
    says: 'dialog_op_field_number',
    keys: ['player', 'number'],
    read: (v) => {
      account(v.player);
      whole(v.number, 1, 99);
    },
  },
  shortlist: {
    says: 'dialog_op_field_shortlist',
    keys: ['player', 'on'],
    read: (v) => {
      account(v.player);
      flag(v.on);
    },
  },
  bid: {
    says: 'dialog_op_field_bid',
    keys: ['player', 'fee'],
    read: (v) => {
      account(v.player);
      fieldMoney(v.fee);
    },
  },
  raise: {
    says: 'dialog_op_field_raise',
    keys: ['deal', 'fee'],
    read: (v) => {
      matching(FIELD_DEAL, v.deal);
      fieldMoney(v.fee);
    },
  },
  terms: {
    says: 'dialog_op_field_terms',
    keys: ['deal', 'wage', 'years', 'status'],
    read: (v) => {
      matching(FIELD_DEAL, v.deal);
      contract(v);
    },
  },
  withdraw: { says: 'dialog_op_field_withdraw', keys: ['deal'], read: (v) => matching(FIELD_DEAL, v.deal) },
  answer: {
    says: 'dialog_op_field_answer',
    keys: ['deal', 'say'],
    optional: ['fee'],
    read: (v) => {
      matching(FIELD_DEAL, v.deal);
      // A counter names its fee, and nothing else does.
      if (oneIn(['accept', 'refuse', 'counter'], v.say) === 'counter') fieldMoney(v.fee, 1);
      else if (v.fee !== undefined) throw new Unreadable();
    },
  },
  renew: {
    says: 'dialog_op_field_renew',
    keys: ['player', 'wage', 'years', 'status'],
    read: (v) => {
      account(v.player);
      contract(v);
    },
  },
  list: {
    says: 'dialog_op_field_list',
    keys: ['player', 'on'],
    read: (v) => {
      account(v.player);
      flag(v.on);
    },
  },
  release: { says: 'dialog_op_field_release', keys: ['player'], read: (v) => account(v.player) },
  promise: {
    says: 'dialog_op_field_promise',
    keys: ['player', 'say'],
    read: (v) => {
      account(v.player);
      oneIn(['yes', 'no'], v.say);
    },
  },
  intake: {
    says: 'dialog_op_field_intake',
    keys: ['sign'],
    read: (v) => {
      const sign = list(v.sign);
      if (sign.length > FIELD_INTAKE) throw new Unreadable();
      distinct(sign.map(account));
    },
  },
  build: { says: 'dialog_op_field_build', keys: ['what'], read: (v) => oneIn(FIELD_BUILDINGS, v.what) },
  way: { says: 'dialog_op_field_ways', keys: ['way'], read: (v) => void buildingWay(v.way) },
  job: { says: 'dialog_op_field_jobs', keys: ['what', 'job'], read: buildingJob },
  'answer-event': { says: 'dialog_op_field_events', keys: ['event', 'say'], read: eventAnswer },
  treat: { says: 'dialog_op_field_treat', keys: ['player'], read: (v) => account(v.player) },
  drill: { says: 'dialog_op_field_drill', keys: ['player', 'drill', 'presses'], read: drill },
  word: {
    says: 'dialog_op_field_word',
    keys: ['player', 'say'],
    read: (v) => {
      account(v.player);
      oneIn(FIELD_SAYS, v.say);
    },
  },
  rest: { says: 'dialog_op_field_rest', keys: ['player'], read: (v) => account(v.player) },
  look: { says: 'dialog_op_field_look', keys: ['look'], read: (v) => groundLook(v.look) },
  dress: { says: 'dialog_op_field_dress', keys: ['dress'], read: (v) => void clubDress(v.dress) },
  read: { says: 'dialog_op_field_read', keys: ['message'], read: (v) => matching(FIELD_MESSAGE, v.message) },
  'take-job': { says: 'dialog_op_field_job', keys: ['club'], read: (v) => fieldClub(v.club) },
};

// What a manager changed while watching one of their matches (`MatchCommand` in the game's `types.ts`).
const FIELD_COMMANDS: Record<string, (v: Fields) => void> = {
  sub: (v) => {
    exactly(v, ['kind', 'on', 'off']);
    distinct([account(v.on), account(v.off)]);
  },
  tactic: (v) => tactic(exactly(v, ['kind', 'tactic']).tactic),
  swap: (v) => {
    exactly(v, ['kind', 'a', 'b']);
    distinct([account(v.a), account(v.b)]);
  },
  plan: (v) => teamPlan(exactly(v, ['kind', 'plan']).plan),
  talk: (v) => oneIn(FIELD_TONES, exactly(v, ['kind', 'tone']).tone),
};

const fieldBegin = (value: unknown, actor: string) => {
  const v = exactly(value, ['club', 'manager', 'seed', 'begun', 'register']);
  // Only ever their own career: the store keeps one begun signed in under that account's name.
  if (v.manager !== actor) throw new Unreadable();
  whole(v.seed, -Number.MAX_SAFE_INTEGER);
  whole(v.begun);
  matching(FIELD_PRINT, v.register);
  return fieldClub(v.club);
};

const matchDay = (actor: string, json: unknown): Described => {
  if (string(json).length > FIELD_BYTES) throw new Unreadable();
  const v = exactly(canonical(json), ['v', 'c', 'i', 'a'], ['h', 'b', 's', 'p', 'of']);
  if (v.v !== 1) throw new Unreadable();
  const career = matching(FIELD_CAREER, v.c);
  const from = whole(v.i);
  if (v.h !== undefined) matching(FIELD_PRINT, v.h);
  // How a career began, or where one begun before careers were kept starts from: only with its first actions.
  if ((v.b !== undefined || v.s !== undefined) && (from !== 0 || (v.b !== undefined && v.s !== undefined))) {
    throw new Unreadable();
  }
  const begins = v.b === undefined ? null : fieldBegin(v.b, actor);
  if (v.s !== undefined) matching(FIELD_PRINT, v.s);
  let part: [number, number] | null = null;
  if (v.p !== undefined || v.of !== undefined) {
    const of = whole(v.of, 1, FIELD_PARTS);
    part = [whole(v.p, 0, of - 1), of];
  }
  const acts = list(v.a);
  if (!acts.length) throw new Unreadable();

  const counts: Record<string, number> = {};
  const add = (key: string, by = 1) => {
    counts[key] = (counts[key] ?? 0) + by;
  };
  const jobs: string[] = [];
  for (const act of acts) {
    const [kind, ...rest] = list(act);
    if (kind === 'g' && rest.length === 0) add('g');
    // Which way of playing a match the career's matches are played by from here: said once, by the game itself.
    else if (kind === 'v' && rest.length === 1) {
      whole(rest[0], 2, MOST_WAYS);
      add('v');
    }
    else if (kind === 'q' && rest.length === 1) {
      matching(FIELD_FIXTURE, rest[0]);
      add('q');
    } else if (kind === 'm' && (rest.length === 2 || rest.length === 3)) {
      matching(FIELD_FIXTURE, rest[0]);
      for (const given of list(rest[1])) {
        const pair = list(given);
        if (pair.length !== 2) throw new Unreadable();
        const [tick, command] = pair;
        whole(tick);
        const c = fields(command);
        oneOf(FIELD_COMMANDS, c.kind)(c);
      }
      if (rest.length === 3) whole(rest[2]);
      add('m');
      add('changes', list(rest[1]).length);
    } else if (kind === 'o' && rest.length === 1) {
      const order = fields(rest[0]);
      const known = oneOf(FIELD_ORDERS, order.kind);
      known.read(exactly(order, ['kind', ...known.keys], known.optional));
      add(order.kind as string);
      if (order.kind === 'take-job') jobs.push(fieldClub(order.club));
    } else {
      throw new Unreadable();
    }
  }

  const rows: SummaryRow[] = [row('dialog_op_game', say('dialog_op_field_pixfield')), row('dialog_op_field_career', career)];
  if (begins) rows.push(row('dialog_op_field_begins', begins));
  if (v.s !== undefined) rows.push(row('dialog_op_field_carried', say('dialog_op_field_carried_value')));
  const countRow = (key: string, label: string) => {
    if (counts[key]) rows.push(row(label, counted(counts[key])));
  };
  countRow('g', 'dialog_op_field_continue');
  countRow('m', 'dialog_op_field_watched');
  countRow('changes', 'dialog_op_field_changes');
  countRow('q', 'dialog_op_field_quick');
  if (counts.v) rows.push(row('dialog_op_field_way', say('dialog_op_field_way_value')));
  for (const [kind, { says }] of Object.entries(FIELD_ORDERS)) {
    if (kind === 'take-job') {
      if (jobs.length) rows.push(row(says, jobs.join(', ')));
    } else {
      countRow(kind, says);
    }
  }
  return {
    actor,
    title: part ? say('dialog_op_field_day_part', String(part[0] + 1), String(part[1])) : say('dialog_op_field_day'),
    rows,
  };
};

// A shared Pixfield league: one world of twenty clubs for everyone, each managed by somebody on Pixa or by the computer
// (Pixtopia's `src/lib/pixfield/league/league.ts`). Each thing a manager does there is one message from their own account
// (`pixtopia.league`), read here as strictly as the game reads it (`readLeagueMove` and `readLeagueOrder` in its
// `league/move.ts`), and no looser than its own screens send it. The dialog can't see the league, so it says what's asked,
// never whether the league will do it: a club can be taken already, a deal gone, a friendly answered.
const LEAGUE_ID = 'pixtopia.league';
const LEAGUE_BYTES = 8192;
const MOST_LEAGUES = 999;
const LEAGUE_COINS = 1e12;
const LEAGUE_WAGE = 1e7;
const LEAGUE_DAYS = 1e6;
const LEAGUE_INTAKE = 12;
// A friendly asked for, as the league names them: the first is f1.
const LEAGUE_FRIENDLY = /^f[1-9][0-9]{0,8}$/;
// A club's own naming: letters of any language, figures, and single spaces, apostrophes, hyphens and full stops between
// them (`isNaming` there), so nothing in it can pass for the wallet speaking.
const LEAGUE_WORDS = /^[\p{L}\p{N}](?:[\p{L}\p{N}]|[ '’.-](?=[\p{L}\p{N}]))*$/u;
const LEAGUE_FOCUS: Record<string, string> = {
  balanced: 'dialog_op_league_focus_balanced',
  finishing: 'dialog_op_league_focus_finishing',
  passing: 'dialog_op_league_focus_passing',
  defending: 'dialog_op_league_focus_defending',
  physical: 'dialog_op_league_focus_physical',
  mind: 'dialog_op_league_focus_mind',
  keeping: 'dialog_op_league_focus_keeping',
  'set-pieces': 'dialog_op_league_focus_set_pieces',
};
const LEAGUE_LOADS: Record<string, string> = {
  light: 'dialog_op_league_load_light',
  normal: 'dialog_op_league_load_normal',
  hard: 'dialog_op_league_load_hard',
};
const LEAGUE_STATUS: Record<string, string> = {
  star: 'dialog_op_league_status_star',
  regular: 'dialog_op_league_status_regular',
  rotation: 'dialog_op_league_status_rotation',
  prospect: 'dialog_op_league_status_prospect',
};
const LEAGUE_BUILDINGS: Record<string, string> = {
  ground: 'dialog_op_league_building_ground',
  training: 'dialog_op_league_building_training',
  academy: 'dialog_op_league_building_academy',
  medical: 'dialog_op_league_building_medical',
  shop: 'dialog_op_league_building_shop',
  analysis: 'dialog_op_league_building_analysis',
};
// What PIXA buys in a league and is kept until it's used (`SHOP` in its `league/shop.ts`); only a treatment is for somebody.
const LEAGUE_USES: Record<string, string> = {
  session: 'dialog_op_league_use_session',
  rush: 'dialog_op_league_use_rush',
  treat: 'dialog_op_league_use_treat',
  hours: 'dialog_op_league_use_hours',
};

// Which way a building goes, what its people do this week and which answer was given, in words.
const LEAGUE_WAYS: Record<string, string> = {
  end: 'dialog_op_league_way_end',
  family: 'dialog_op_league_way_family',
  roof: 'dialog_op_league_way_roof',
  boxes: 'dialog_op_league_way_boxes',
  gym: 'dialog_op_league_way_gym',
  hall: 'dialog_op_league_way_hall',
  science: 'dialog_op_league_way_science',
  coaches: 'dialog_op_league_way_coaches',
  house: 'dialog_op_league_way_house',
  network: 'dialog_op_league_way_network',
  reserves: 'dialog_op_league_way_reserves',
  window: 'dialog_op_league_way_window',
  rehab: 'dialog_op_league_way_rehab',
  strap: 'dialog_op_league_way_strap',
  wing: 'dialog_op_league_way_wing',
  clinic: 'dialog_op_league_way_clinic',
  store: 'dialog_op_league_way_store',
  corner: 'dialog_op_league_way_corner',
  names: 'dialog_op_league_way_names',
  world: 'dialog_op_league_way_world',
  film: 'dialog_op_league_way_film',
  desk: 'dialog_op_league_way_desk',
  bench: 'dialog_op_league_way_bench',
  dossier: 'dialog_op_league_way_dossier',
};
const LEAGUE_JOBS: Record<string, string> = {
  any: 'dialog_op_league_job_any',
  keepers: 'dialog_op_league_job_keepers',
  defenders: 'dialog_op_league_job_defenders',
  midfielders: 'dialog_op_league_job_midfielders',
  forwards: 'dialog_op_league_job_forwards',
  legs: 'dialog_op_league_job_legs',
  injured: 'dialog_op_league_job_injured',
  checks: 'dialog_op_league_job_checks',
  shirts: 'dialog_op_league_job_shirts',
  scarves: 'dialog_op_league_job_scarves',
  children: 'dialog_op_league_job_children',
  rival: 'dialog_op_league_job_rival',
  us: 'dialog_op_league_job_us',
  market: 'dialog_op_league_job_market',
};
const LEAGUE_ANSWERS: Record<string, string> = {
  a: 'dialog_op_league_event_a',
  b: 'dialog_op_league_event_b',
  c: 'dialog_op_league_event_c',
};

// A manager's own hours (`career/coaching.ts` there): a session with one player, or what was said to them.
const LEAGUE_DRILLS: Record<string, string> = {
  shooting: 'dialog_op_league_drill_shooting',
  passing: 'dialog_op_league_drill_passing',
  dribbling: 'dialog_op_league_drill_dribbling',
  defending: 'dialog_op_league_drill_defending',
  keeping: 'dialog_op_league_drill_keeping',
  fitness: 'dialog_op_league_drill_fitness',
};
const LEAGUE_SAYS: Record<string, string> = {
  praise: 'dialog_op_league_word_praise',
  push: 'dialog_op_league_word_push',
  reassure: 'dialog_op_league_word_reassure',
};

type Said = { title: string; rows?: SummaryRow[] };
const clubWords = (value: unknown, least: number, most: number) => {
  const text = string(value);
  const length = [...text].length;
  if (
    length < least ||
    length > most ||
    !LEAGUE_WORDS.test(text) ||
    text !== text.normalize('NFC').replace(/\s+/g, ' ').trim()
  ) {
    throw new Unreadable();
  }
  return text;
};
const playerRow = (value: unknown) => row('dialog_op_league_player', handle(value));
const coinsRow = (value: unknown, least = 0) =>
  row('dialog_op_league_fee', say('dialog_op_league_coins', counted(whole(value, least, LEAGUE_COINS))));
const contractRows = (v: Fields) => {
  const years = whole(v.years, 1, 5);
  return [
    row('dialog_op_league_wage', say('dialog_op_league_a_week', counted(whole(v.wage, 1, LEAGUE_WAGE)))),
    row('dialog_op_league_length', years === 1 ? say('dialog_op_league_year') : say('dialog_op_league_years', String(years))),
    row('dialog_op_league_status', say(oneOf(LEAGUE_STATUS, v.status))),
  ];
};
const deal = (v: Fields) => matching(FIELD_DEAL, v.deal);
const friendlyRow = (value: unknown) =>
  row('dialog_op_league_friendly', `#${matching(LEAGUE_FRIENDLY, value).slice(1)}`);

// What a manager does at their club, as a career of one's own orders it: everything but the team, how it plays, reading
// and the shortlist, which stay on their own device until the team sheet goes.
const LEAGUE_ORDERS: Record<string, { keys: string[]; optional?: string[]; read: (v: Fields) => Said }> = {
  'auto-pick': { keys: [], read: () => ({ title: say('dialog_op_league_auto_pick') }) },
  training: {
    keys: ['focus', 'load'],
    read: (v) => ({
      title: say('dialog_op_league_training'),
      rows: [
        row('dialog_op_league_focus', say(oneOf(LEAGUE_FOCUS, v.focus))),
        row('dialog_op_league_load', say(oneOf(LEAGUE_LOADS, v.load))),
      ],
    }),
  },
  focus: {
    keys: ['player', 'focus'],
    read: (v) => ({
      title: say('dialog_op_league_player_focus'),
      rows: [
        playerRow(v.player),
        row(
          'dialog_op_league_focus',
          v.focus === null ? say('dialog_op_league_focus_squad') : say(LEAGUE_FOCUS[oneIn(FIELD_FOCUS, v.focus)]),
        ),
      ],
    }),
  },
  number: {
    keys: ['player', 'number'],
    read: (v) => ({
      title: say('dialog_op_league_number'),
      rows: [playerRow(v.player), row('dialog_op_league_shirt', String(whole(v.number, 1, 99)))],
    }),
  },
  bid: {
    keys: ['player', 'fee'],
    read: (v) => ({ title: say('dialog_op_league_bid'), rows: [playerRow(v.player), coinsRow(v.fee)] }),
  },
  raise: {
    keys: ['deal', 'fee'],
    read: (v) => {
      deal(v);
      return { title: say('dialog_op_league_raise'), rows: [coinsRow(v.fee)] };
    },
  },
  terms: {
    keys: ['deal', 'wage', 'years', 'status'],
    read: (v) => {
      deal(v);
      return { title: say('dialog_op_league_terms'), rows: contractRows(v) };
    },
  },
  withdraw: {
    keys: ['deal'],
    read: (v) => {
      deal(v);
      return { title: say('dialog_op_league_withdraw') };
    },
  },
  answer: {
    keys: ['deal', 'say'],
    optional: ['fee'],
    read: (v) => {
      deal(v);
      const answer = oneIn(['accept', 'refuse', 'counter'], v.say);
      // A counter names its fee, and nothing else does.
      if (answer === 'counter') return { title: say('dialog_op_league_counter'), rows: [coinsRow(v.fee, 1)] };
      if (v.fee !== undefined) throw new Unreadable();
      return { title: say(answer === 'accept' ? 'dialog_op_league_accept_offer' : 'dialog_op_league_refuse_offer') };
    },
  },
  renew: {
    keys: ['player', 'wage', 'years', 'status'],
    read: (v) => ({ title: say('dialog_op_league_renew'), rows: [playerRow(v.player), ...contractRows(v)] }),
  },
  list: {
    keys: ['player', 'on'],
    read: (v) => ({
      title: say(flag(v.on) ? 'dialog_op_league_list' : 'dialog_op_league_unlist'),
      rows: [playerRow(v.player)],
    }),
  },
  release: { keys: ['player'], read: (v) => ({ title: say('dialog_op_league_release'), rows: [playerRow(v.player)] }) },
  promise: {
    keys: ['player', 'say'],
    read: (v) => ({
      title: say(oneIn(['yes', 'no'], v.say) === 'yes' ? 'dialog_op_league_promise' : 'dialog_op_league_promise_no'),
      rows: [playerRow(v.player)],
    }),
  },
  intake: {
    keys: ['sign'],
    read: (v) => {
      const sign = list(v.sign);
      if (sign.length > LEAGUE_INTAKE) throw new Unreadable();
      const signed = distinct(sign.map(account));
      return {
        title: say('dialog_op_league_intake'),
        rows: [
          row(
            'dialog_op_league_signed',
            signed.length ? signed.map((who) => `@${who}`).join(', ') : say('dialog_op_league_nobody'),
          ),
        ],
      };
    },
  },
  build: {
    keys: ['what'],
    read: (v) => ({
      title: say('dialog_op_league_build'),
      rows: [row('dialog_op_league_building', say(oneOf(LEAGUE_BUILDINGS, v.what)))],
    }),
  },
  way: {
    keys: ['way'],
    read: (v) => {
      const { building, way } = buildingWay(v.way);
      return {
        title: say('dialog_op_league_way'),
        rows: [
          row('dialog_op_league_building', say(LEAGUE_BUILDINGS[building])),
          row('dialog_op_league_way_chosen', say(LEAGUE_WAYS[way])),
        ],
      };
    },
  },
  job: {
    keys: ['what', 'job'],
    read: (v) => {
      const job = buildingJob(v);
      const work = v.what === 'ground' ? say('dialog_op_league_job_ticket', job.slice(1)) : say(LEAGUE_JOBS[job]);
      return {
        title: say('dialog_op_league_job'),
        rows: [row('dialog_op_league_building', say(oneOf(LEAGUE_BUILDINGS, v.what))), row('dialog_op_league_job_chosen', work)],
      };
    },
  },
  'answer-event': {
    keys: ['event', 'say'],
    read: (v) => ({
      title: say('dialog_op_league_event'),
      rows: [row('dialog_op_league_event_answer', say(LEAGUE_ANSWERS[eventAnswer(v)]))],
    }),
  },
  treat: { keys: ['player'], read: (v) => ({ title: say('dialog_op_league_treat'), rows: [playerRow(v.player)] }) },
  drill: {
    keys: ['player', 'drill', 'presses'],
    read: (v) => {
      drill(v);
      return {
        title: say('dialog_op_league_drill'),
        rows: [playerRow(v.player), row('dialog_op_league_drill_kind', say(oneOf(LEAGUE_DRILLS, v.drill)))],
      };
    },
  },
  word: {
    keys: ['player', 'say'],
    read: (v) => ({
      title: say('dialog_op_league_word'),
      rows: [playerRow(v.player), row('dialog_op_league_word_said', say(oneOf(LEAGUE_SAYS, v.say)))],
    }),
  },
  rest: { keys: ['player'], read: (v) => ({ title: say('dialog_op_league_rest'), rows: [playerRow(v.player)] }) },
  look: {
    keys: ['look'],
    read: (v) => {
      groundLook(v.look);
      const { stand } = fields(v.look);
      return {
        title: say('dialog_op_league_look'),
        rows:
          stand === undefined
            ? []
            : [row('dialog_op_league_stand', string(stand) || say('dialog_op_league_stand_none'))],
      };
    },
  },
  dress: {
    keys: ['dress'],
    read: (v) => ({ title: say(clubDress(v.dress) ? 'dialog_op_league_dress' : 'dialog_op_league_dress_own') }),
  },
};

const LEAGUE_MOVES: Record<string, { keys: string[]; optional?: string[]; read: (v: Fields) => Said }> = {
  // Only a second-division club nobody manages can be taken, and only by somebody who manages none: the league's to say.
  take: { keys: ['club'], read: (v) => ({ title: say('dialog_op_league_take', fieldClub(v.club)) }) },
  name: {
    keys: ['name', 'short', 'code', 'ground'],
    read: (v) => ({
      title: say('dialog_op_league_name'),
      rows: [
        row('dialog_op_league_club_name', clubWords(v.name, 3, 24)),
        row('dialog_op_league_short', clubWords(v.short, 2, 12)),
        row('dialog_op_league_code', matching(/^[A-Z]{3}$/, v.code)),
        row('dialog_op_league_ground', clubWords(v.ground, 3, 24)),
      ],
    }),
  },
  // The team and how it plays, for the matches from now on.
  sheet: {
    keys: ['tactic', 'eleven', 'bench'],
    read: (v) => {
      tactic(v.tactic);
      const eleven = list(v.eleven);
      const bench = list(v.bench);
      if (eleven.length !== FIELD_ELEVEN || bench.length > FIELD_BENCH) throw new Unreadable();
      distinct([...eleven, ...bench].map(account));
      const plan = fields(v.tactic);
      return {
        title: say('dialog_op_league_sheet'),
        rows: [
          row('dialog_op_league_shape', say('dialog_op_league_shape_value', string(plan.withShape), string(plan.withoutShape))),
          ...(plan.captain === undefined ? [] : [row('dialog_op_league_captain', handle(plan.captain))]),
          row('dialog_op_league_bench', counted(bench.length)),
        ],
      };
    },
  },
  leave: { keys: [], read: () => ({ title: say('dialog_op_league_leave') }) },
  do: {
    keys: ['o'],
    read: (v) => {
      const order = fields(v.o);
      const known = oneOf(LEAGUE_ORDERS, order.kind);
      return known.read(exactly(order, ['kind', ...known.keys], known.optional));
    },
  },
  use: {
    keys: ['item'],
    optional: ['player'],
    read: (v) => {
      const item = oneOf(LEAGUE_USES, v.item);
      // A treatment is for one of their players, and nothing else is for anybody.
      if ((v.item === 'treat') !== (v.player !== undefined)) throw new Unreadable();
      return {
        title: say('dialog_op_league_use'),
        rows: [row('dialog_op_league_what', say(item)), ...(v.player === undefined ? [] : [playerRow(v.player)])],
      };
    },
  },
  // At their own ground. A club nobody manages says yes as it's asked; another manager's answers.
  challenge: {
    keys: ['club', 'day'],
    read: (v) => ({
      title: say('dialog_op_league_challenge', fieldClub(v.club)),
      rows: [row('dialog_op_league_when', say('dialog_op_league_day', counted(whole(v.day, 0, LEAGUE_DAYS))))],
    }),
  },
  reply: {
    keys: ['id', 'say'],
    read: (v) => ({
      title: say(oneIn(['accept', 'decline'], v.say) === 'accept' ? 'dialog_op_league_accept' : 'dialog_op_league_decline'),
      rows: [friendlyRow(v.id)],
    }),
  },
  'call-off': { keys: ['id'], read: (v) => ({ title: say('dialog_op_league_call_off'), rows: [friendlyRow(v.id)] }) },
};

const leagueMove = (actor: string, json: unknown): Described => {
  if (string(json).length > LEAGUE_BYTES) throw new Unreadable();
  const v = fields(canonical(json));
  if (v.v !== 1) throw new Unreadable();
  const league = whole(v.l, 1, MOST_LEAGUES);
  const move = oneOf(LEAGUE_MOVES, v.k);
  const { title, rows = [] } = move.read(exactly(v, ['v', 'l', 'k', ...move.keys], move.optional));
  return {
    actor,
    title,
    rows: [row('dialog_op_game', say('dialog_op_field_pixfield')), row('dialog_op_league', String(league)), ...rows],
  };
};

// A fantasy five for a round of a Pixfield league (`pixtopia.fantasy`, Pixtopia's `src/lib/pixfield/fantasy/move.ts`): who's
// in each place, in the game's own order, and which of them is captain.
const FANTASY_ID = 'pixtopia.fantasy';
const FANTASY_BYTES = 400;
const FANTASY_PLACES = [
  'dialog_op_fantasy_keeper',
  'dialog_op_fantasy_defender',
  'dialog_op_fantasy_midfielder',
  'dialog_op_fantasy_forward',
  'dialog_op_fantasy_anybody',
];
const fantasyFive = (actor: string, json: unknown): Described => {
  if (string(json).length > FANTASY_BYTES) throw new Unreadable();
  const v = exactly(canonical(json), ['v', 'l', 'd', 'p', 'c']);
  if (v.v !== 1) throw new Unreadable();
  const five = list(v.p).map(handle);
  if (five.length !== FANTASY_PLACES.length || new Set(five).size !== five.length) throw new Unreadable();
  const captain = five[whole(v.c, 0, five.length - 1)];
  return {
    actor,
    title: say('dialog_op_fantasy_pick'),
    rows: [
      row('dialog_op_game', say('dialog_op_field_pixfield')),
      row('dialog_op_league', String(whole(v.l, 1, MOST_LEAGUES))),
      row('dialog_op_league_when', say('dialog_op_league_day', counted(whole(v.d, 0, LEAGUE_DAYS)))),
      ...five.map((player, place) => row(FANTASY_PLACES[place], player)),
      row('dialog_op_league_captain', captain),
    ],
  };
};

// PixAce and PixKart, Pixtopia's two hero card games. Each flight, race and visit to the hangar or the workshop is one app
// message from the player's own account, read here as strictly as the games read them (Pixtopia's
// `src/lib/pixace/ace-move.ts` and `src/lib/pixkart/kart-move.ts`). None of it spends anything but what's won in the game: a
// part bought with PIXA is a transfer, which is always asked about. `v` isn't how the message is written but which rules it was
// played by, which the games change whenever flying or driving does, so any is read; and a world, a track or a hero the wallet
// has no name for yet is shown as the message writes it, a few plain letters.
const ACE_ID = 'pixtopia.ace';
const ACE_BYTES = 2048;
const KART_ID = 'pixtopia.kart';
const KART_BYTES = 8192;
const MOST_RULES = 999;
// Names, so never translated.
const HEROES: Record<string, string> = {
  mallow: 'Mallow', zeph: 'Zeph', orlo: 'Orlo', ottoline: 'Ottoline', pyra: 'Pyra', fenwick: 'Fenwick', lyra: 'Lyra', rook: 'Rook', nona: 'Nona',
};
const ACE_RECRUITS: Record<string, string> = { sprout: 'Sprout', bean: 'Bean', nettle: 'Nettle' };
const ACE_WORLDS: Record<string, string> = {
  blossom: 'Blossom Reach', thunder: 'The Thunderhead', wreck: 'The Wreckyards', bells: 'The Drowned Bells', cinder: 'Cinder Maw',
  hedge: 'The Last Hedge', palace: 'The Palace of Strings', forts: 'The Star Forts', lamps: 'The Long Lamplight',
};
const KART_TRACKS: Record<string, string> = {
  petal: 'Petal Run', cinder: 'Cinder Deep', glowcap: 'Glowcap Hollow', whaleback: 'Whaleback', cascade: 'Cascade Arches',
  saltglass: 'Saltglass Flats', rootway: 'Rootway Market', eclipse: 'Eclipse Way', ringfall: 'Ringfall', emberbowl: 'Emberbowl',
};
const PACES: Record<string, string> = { breeze: 'Breeze', gale: 'Gale', storm: 'Storm' };
const named = (table: Record<string, string>, id: string) => (hasOwn(table, id) ? table[id] : id);
// A hero card is its hero and its number.
const heroCard = (value: unknown) => {
  const [hero, serial] = matching(/^[a-z]{3,12}#[1-9][0-9]{0,3}$/, value).split('#');
  return `${named(HEROES, hero)} #${serial}`;
};
// The Pixa block it began in and the start of that block's ID, which begins with the block's own number.
const beganIn = (value: unknown) => {
  const block = list(value);
  if (block.length !== 2) throw new Unreadable();
  const id = matching(/^[0-9a-f]{16}$/, block[1]);
  if (parseInt(id.slice(0, 8), 16) !== whole(block[0], 1, 0xffffffff)) throw new Unreadable();
};
const three = (value: unknown) => {
  const figures = list(value);
  if (figures.length !== 3) throw new Unreadable();
  return figures;
};
const outOf = (value: number, most: number) => say('dialog_op_out_of', String(value), String(most));
const LOG = /^[0-9a-f]{32}$/;

const ACE_KIT = /^[1-9][1-3](?:00|[1-9][1-3]){3}[1-3]{4}$/;
const ACE_LOOK = /^[a-z]{2,12}(?:\.[a-z]{2,12}){7}(?:\.[A-Z0-9]{1,3})?$/;
const aceMove = (actor: string, json: unknown): Described => {
  if (string(json).length > ACE_BYTES) throw new Unreadable();
  const v = fields(canonical(json));
  whole(v.v, 1, MOST_RULES);
  const ship = row(
    'dialog_op_ace_ship',
    typeof v.s === 'string' && hasOwn(ACE_RECRUITS, v.s) ? ACE_RECRUITS[v.s] : heroCard(v.s),
  );
  const game = row('dialog_op_game', say('dialog_op_ace_pixace'));
  if (v.a === 'yard') {
    exactly(v, ['v', 'a', 's', 'o', 'k', 'd']);
    matching(/^[0-3]{25,60}$/, v.o);
    matching(ACE_KIT, v.k);
    matching(ACE_LOOK, v.d);
    return { actor, title: say('dialog_op_ace_yard'), rows: [game, ship] };
  }
  const life = v.a === 'life';
  if (!life && v.a !== 'fly') throw new Unreadable();
  exactly(v, life ? ['v', 'a', 's', 'b', 'r', 'g'] : ['v', 'a', 's', 'l', 'w', 'k', 'b', 'r', 'g']);
  beganIn(v.b);
  matching(LOG, v.g);
  const [score, got, bolts] = three(v.r);
  const most = life ? 9 : 3;
  const where = life
    ? []
    : [
        row('dialog_op_ace_world', named(ACE_WORLDS, matching(/^[a-z]{3,12}$/, v.l))),
        row('dialog_op_ace_wind', oneOf(PACES, v.w)),
      ];
  if (!life) matching(ACE_KIT, v.k);
  return {
    actor,
    title: say(life ? 'dialog_op_ace_life' : 'dialog_op_ace_fly'),
    rows: [
      game,
      ship,
      ...where,
      row('dialog_op_ace_score', counted(whole(score, 0, 2_000_000_000))),
      row(life ? 'dialog_op_ace_worlds' : 'dialog_op_ace_stars', outOf(whole(got, 0, most), most)),
      row('dialog_op_ace_bolts', counted(whole(bolts, 0, 1_000_000))),
    ],
  };
};

const KART_RUNS: Record<string, string> = {
  race: 'dialog_op_kart_race',
  trial: 'dialog_op_kart_trial',
  cup: 'dialog_op_kart_cup',
  boss: 'dialog_op_kart_boss',
  live: 'dialog_op_kart_live',
  battle: 'dialog_op_kart_battle',
};
const KART_FITTED = /^[0-3]{6}[01]{2}$/;
const MOST_RACE_MS = 600_000;
// 83450 is 1:23.450.
const raceTime = (ms: number) =>
  `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`;
const kartMove = (actor: string, json: unknown): Described => {
  if (string(json).length > KART_BYTES) throw new Unreadable();
  const v = fields(canonical(json));
  whole(v.v, 1, MOST_RULES);
  const kart = row('dialog_op_kart_kart', v.c === '' ? say('dialog_op_kart_loaner') : heroCard(v.c));
  const game = row('dialog_op_game', say('dialog_op_kart_pixkart'));
  if (v.a === 'work') {
    exactly(v, ['v', 'a', 'c', 'o', 'm', 'd']);
    matching(/^[0-3]{6}$/, v.o);
    matching(KART_FITTED, v.m);
    three(v.d).forEach((look) => matching(/^[a-z]{2,16}$/, look));
    return { actor, title: say('dialog_op_kart_work'), rows: [game, kart] };
  }
  if (v.a !== 'run') throw new Unreadable();
  const title = say(oneOf(KART_RUNS, v.k));
  // A race against other people says where its log is kept; every other run carries the buttons it was driven with.
  const live = v.k === 'live';
  const cup = v.k === 'cup';
  const battle = v.k === 'battle';
  exactly(v, ['v', 'a', 'k', 't', 'p', 'c', 'm', 'b', 'r', ...(cup ? ['n'] : []), live ? 'g' : 'i']);
  matching(KART_FITTED, v.m);
  beganIn(v.b);
  if (live) matching(LOG, v.g);
  else matching(/^[A-Za-z0-9_-]{2,8000}$/, v.i);
  const [time, place, last] = three(v.r);
  const lap = battle ? 0 : whole(last, live ? 0 : 1, MOST_RACE_MS);
  return {
    actor,
    title,
    rows: [
      game,
      kart,
      row(battle ? 'dialog_op_kart_arena' : 'dialog_op_kart_track', named(KART_TRACKS, matching(/^[a-z]{3,16}$/, v.t))),
      row('dialog_op_kart_pace', oneOf(PACES, v.p)),
      ...(cup ? [row('dialog_op_kart_leg', outOf(whole(v.n, 0, 3) + 1, 4))] : []),
      row('dialog_op_kart_time', raceTime(whole(time, 1, MOST_RACE_MS))),
      row('dialog_op_kart_place', String(whole(place, 1, 8))),
      ...(battle ? [row('dialog_op_kart_points', String(whole(last, 0, 999)))] : []),
      ...(lap ? [row('dialog_op_kart_lap', raceTime(lap))] : []),
    ],
  };
};

// Pixdraft and Pixfray, Pixtopia's two battle games: one app message as a ranked run or a match ends, read here as strictly as
// the games read them (Pixtopia's `src/lib/pixdraft/draft-move.ts` and `src/lib/pixfray/fray-move.ts`). The run or match itself
// is kept by the game, and what's here is what it came to and the start of its hash. A hero the wallet has no name for yet is
// shown as the message writes it.
const DRAFT_ID = 'pixtopia.draft';
const FRAY_ID = 'pixtopia.fray';
const BATTLE_BYTES = 512;
const BATTLE = /^[a-z0-9]{12}$/;
const leader = (value: unknown) => {
  const written = matching(/^[a-z]{3,12}(?:#[1-9][0-9]{0,3})?$/, value);
  return written.includes('#') ? heroCard(written) : named(HEROES, written);
};
const battleOf = (json: unknown, what: string) => {
  if (string(json).length > BATTLE_BYTES) throw new Unreadable();
  const v = exactly(canonical(json), ['v', 'a', 'id', 'k', 'h', 'r', 'g']);
  if (v.v !== 1 || v.a !== what) throw new Unreadable();
  matching(BATTLE, v.id);
  matching(LOG, v.g);
  return v;
};
const DRAFT_RUNS: Record<string, string> = { ladder: 'dialog_op_draft_ladder', day: 'dialog_op_draft_day' };
// The most a run can come to: rounds won, hearts left and rounds played (`MOST` in Pixtopia's draft-move.ts). A run was ten wins
// and five hearts until the bigger game made it twenty and ten, and the message doesn't say which it was of, so each is said as
// a number by itself, never "of" a total.
const DRAFT_MOST = [20, 10, 40] as const;
const draftMove = (actor: string, json: unknown): Described => {
  const v = battleOf(json, 'run');
  const [won, hearts, rounds] = three(v.r);
  return {
    actor,
    title: say(oneOf(DRAFT_RUNS, v.k)),
    rows: [
      row('dialog_op_game', say('dialog_op_draft_pixdraft')),
      row('dialog_op_draft_leader', leader(v.h)),
      row('dialog_op_draft_won', String(whole(won, 0, DRAFT_MOST[0]))),
      row('dialog_op_draft_hearts', String(whole(hearts, 0, DRAFT_MOST[1]))),
      row('dialog_op_draft_rounds', String(whole(rounds, 1, DRAFT_MOST[2]))),
    ],
  };
};
const FRAY_MATCHES: Record<string, string> = {
  ladder: 'dialog_op_fray_ladder',
  day: 'dialog_op_fray_day',
  friends: 'dialog_op_fray_friends',
};
const frayMove = (actor: string, json: unknown): Described => {
  const v = battleOf(json, 'match');
  const figures = list(v.r);
  if (figures.length !== 6) throw new Unreadable();
  const [won, seconds, ...did] = figures;
  const took = whole(seconds, 1, 600);
  const [kos, falls, helps, towers] = did.map((figure) => String(whole(figure, 0, 200)));
  return {
    actor,
    title: say(oneOf(FRAY_MATCHES, v.k)),
    rows: [
      row('dialog_op_game', say('dialog_op_fray_pixfray')),
      row('dialog_op_fray_hero', leader(v.h)),
      row('dialog_op_fray_result', say(whole(won, 0, 1) ? 'dialog_op_fray_won' : 'dialog_op_fray_lost')),
      row('dialog_op_kart_time', `${Math.floor(took / 60)}:${String(took % 60).padStart(2, '0')}`),
      row('dialog_op_fray_kos', kos),
      row('dialog_op_fray_falls', falls),
      row('dialog_op_fray_helps', helps),
      row('dialog_op_fray_towers', towers),
    ],
  };
};

const gameMove = (actor: string, payload: unknown): Described => {
  const move = exactly(payload, ['v', 'do']);
  if (move.v !== 1) throw new Unreadable();
  const actions = list(move.do);
  if (!actions.length || actions.length > MOST_GAME_ACTIONS) {
    throw new Unreadable();
  }
  const steps = actions.map((action) => {
    const parts = list(action);
    if (parts.length !== 2) throw new Unreadable();
    return oneOf(GAME_ACTIONS, parts[0])(parts[1], actor);
  });
  if (steps.length === 1) {
    const [{ says, rows = [] }] = steps;
    return {
      actor,
      title: says,
      rows: [row('dialog_op_game', say('dialog_op_game_pixholm')), ...rows],
    };
  }
  return {
    actor,
    title: say('dialog_op_game_moves', String(steps.length)),
    rows: steps.flatMap(({ says, rows = [] }) => [
      row('dialog_op_game_move', says),
      ...rows,
    ]),
  };
};

const customJson = (v: Fields): Described => {
  const auths = [...list(v.required_auths), ...list(v.required_posting_auths)];
  if (auths.length !== 1) throw new Unreadable();
  const actor = account(auths[0]);
  // These are only ever signed with the posting key, and read only as their apps write them.
  if (
    v.id === GAME_ID ||
    v.id === CREW_CALL_ID ||
    v.id === PLACE_ID ||
    v.id === FIELD_ID ||
    v.id === LEAGUE_ID ||
    v.id === FANTASY_ID ||
    v.id === ACE_ID ||
    v.id === KART_ID ||
    v.id === DRAFT_ID ||
    v.id === FRAY_ID ||
    v.id === 'rc'
  ) {
    exactly(v, ['id', 'json', 'required_auths', 'required_posting_auths']);
    if (list(v.required_auths).length) throw new Unreadable();
    if (v.id === PLACE_ID) return mapPins(actor, v.json);
    if (v.id === FIELD_ID) return matchDay(actor, v.json);
    if (v.id === LEAGUE_ID) return leagueMove(actor, v.json);
    if (v.id === FANTASY_ID) return fantasyFive(actor, v.json);
    if (v.id === ACE_ID) return aceMove(actor, v.json);
    if (v.id === KART_ID) return kartMove(actor, v.json);
    if (v.id === DRAFT_ID) return draftMove(actor, v.json);
    if (v.id === FRAY_ID) return frayMove(actor, v.json);
    const payload = canonical(v.json);
    if (v.id === GAME_ID) return gameMove(actor, payload);
    if (v.id === CREW_CALL_ID) return crewCall(actor, payload);
    return lendRc(actor, payload);
  }
  let payload: unknown;
  try {
    payload = JSON.parse(string(v.json));
  } catch {
    throw new Unreadable();
  }
  if (v.id === 'follow') return follow(actor, payload);
  if (v.id === 'community') return portal(actor, payload);
  throw new Unreadable();
};

// Who holds it isn't enough: weights decide who can act alone. So they're shown with what's needed,
// and a change that leaves it out of reach isn't read as something ordinary.
export const authorityText = (value: unknown) => {
  const v = fields(value);
  const threshold = whole(v.weight_threshold, 1, 0xffffffff);
  const holder = (name: string, auth: unknown) => {
    const weight = whole(list(auth)[1], 1, 0xffff);
    return { weight, text: `${name} (${weight})` };
  };
  const holders = [
    ...list(v.account_auths).map((auth) =>
      holder(handle(list(auth)[0]), auth),
    ),
    ...list(v.key_auths).map((auth) =>
      holder(matching(PUBLIC_KEY, list(auth)[0]), auth),
    ),
  ];
  if (!holders.length) return say('dialog_op_nobody');
  if (holders.reduce((sum, { weight }) => sum + weight, 0) < threshold) {
    throw new Unreadable();
  }
  return say(
    'dialog_op_holders',
    String(threshold),
    holders.map(({ text }) => text).join(', '),
  );
};

const accountUpdate = (v: Fields): Described => {
  const actor = account(v.account);
  const changes = (
    [
      ['owner', 'dialog_op_owner'],
      ['active', 'dialog_op_active'],
      ['posting', 'dialog_op_posting'],
    ] as const
  ).flatMap(([field, label]) =>
    v[field] ? [row(label, authorityText(v[field]))] : [],
  );
  const memo = v.memo_key
    ? [row('dialog_op_memo_key', matching(PUBLIC_KEY, v.memo_key))]
    : [];
  if (changes.length) {
    return {
      actor,
      title: say('dialog_op_change_control'),
      warning: say('dialog_op_change_control_warning'),
      rows: [...changes, ...memo],
    };
  }
  return {
    actor,
    title: say(memo.length ? 'dialog_op_update_account' : 'dialog_op_profile'),
    rows: memo,
  };
};

const createAccount = (v: Fields, fee?: string): Described => {
  if (v.extensions !== undefined) none(v.extensions);
  return {
    actor: account(v.creator),
    title: say('dialog_op_create_account', handle(v.new_account_name)),
    rows: [
      ...(fee ? [row('dialog_op_fee', fee)] : []),
      row('dialog_op_owner', authorityText(v.owner)),
      row('dialog_op_active', authorityText(v.active)),
      row('dialog_op_posting', authorityText(v.posting)),
      row('dialog_op_memo_key', matching(PUBLIC_KEY, v.memo_key)),
    ],
  };
};

// Native NFTs, from Pixa's hardfork 31: one operation, whose action is named by its number in the node's
// order (as Pixtopia sends it) or by the node's own name. Read as strictly as the node checks it.
const NFT_ACTIONS = ['nft_mint', 'nft_list', 'nft_unlist', 'nft_buy', 'nft_transfer'];
const NFT_EDITIONS = 10000;
const NFT_ROYALTY = 2500;
const NFT_LICENSE_BYTES = 72 * 1024;
const NFT_PERMLINK_BYTES = 256;
const NFT_NEVER = '2106-02-07T06:28:15';
const PXS = /^\d+\.\d{3} PXS$/;
const CHAIN_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/;

const utf8Bytes = (text: string) => {
  let bytes = 0;
  for (const character of text) {
    const code = character.codePointAt(0)!;
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
  }
  return bytes;
};
const pxsPrice = (value: unknown) => {
  const price = matching(PXS, value);
  if (isZero(price)) throw new Unreadable();
  return price;
};
const nftPermlink = (value: unknown) => {
  const text = string(value);
  if (!text || utf8Bytes(text) > NFT_PERMLINK_BYTES) throw new Unreadable();
  return text;
};
// A time as the node writes one, from 1970 to the largest it has.
const chainTime = (value: unknown) => {
  const text = matching(CHAIN_TIME, value);
  const seconds = Date.parse(`${text}Z`) / 1000;
  if (
    !Number.isInteger(seconds) ||
    seconds < 0 ||
    seconds > 0xffffffff ||
    new Date(seconds * 1000).toISOString().slice(0, 19) !== text
  ) {
    throw new Unreadable();
  }
  return text;
};
const copyOf = (edition: number, reserve: string) =>
  edition ? String(edition) : say(reserve);

const nftOperation = (value: Fields): Described => {
  const v = exactly(value, ['account', 'action', 'extensions']);
  none(v.extensions);
  const actor = account(v.account);
  const [tag, details] = list(v.action);
  if (list(v.action).length !== 2) throw new Unreadable();
  const kind =
    typeof tag === 'number'
      ? whole(tag, 0, NFT_ACTIONS.length - 1)
      : NFT_ACTIONS.indexOf(string(tag));
  if (kind < 0) throw new Unreadable();
  if (kind === 0) {
    const a = exactly(details, [
      'permlink',
      'editions',
      'royalty',
      'license',
      'fee',
      'extensions',
    ]);
    none(a.extensions);
    const editions = whole(a.editions, 1, NFT_EDITIONS);
    const license = string(a.license);
    if (utf8Bytes(license) > NFT_LICENSE_BYTES) throw new Unreadable();
    // The node takes exactly 1.000 PXS a copy, and burns it.
    const fee = matching(PXS, a.fee);
    if (fee !== `${editions}.000 PXS`) throw new Unreadable();
    const terms = shown(license, BODY_PREVIEW);
    return {
      actor,
      title: say('dialog_op_nft_mint'),
      rows: [
        row('dialog_op_post', postOf(actor, nftPermlink(a.permlink))),
        row('dialog_op_nft_copies', String(editions)),
        row(
          'dialog_op_nft_royalty',
          percent(whole(a.royalty, 0, NFT_ROYALTY)),
        ),
        ...(terms ? [row('dialog_op_nft_license', terms)] : []),
        row('dialog_op_fee', say('dialog_op_nft_burned', fee)),
      ],
      warning: say('dialog_op_nft_mint_warning'),
    };
  }
  const a = exactly(
    details,
    [
      'author',
      'permlink',
      'edition',
      'extensions',
      ...(kind === 1 || kind === 3 ? ['price'] : []),
      ...(kind === 4 ? ['to'] : []),
    ],
    kind === 1 ? ['expiration'] : [],
  );
  none(a.extensions);
  const edition = whole(a.edition, 0, NFT_EDITIONS);
  const post = row('dialog_op_post', postOf(a.author, nftPermlink(a.permlink)));
  switch (kind) {
    case 1: {
      const price = pxsPrice(a.price);
      const ends =
        a.expiration === undefined ? NFT_NEVER : chainTime(a.expiration);
      return {
        actor,
        title: say(
          edition ? 'dialog_op_nft_offer' : 'dialog_op_nft_offer_reserve',
          price,
        ),
        rows: [
          post,
          row('dialog_op_nft_copy', copyOf(edition, 'dialog_op_nft_reserve')),
          ...(ends === NFT_NEVER ? [] : [row('dialog_op_nft_ends', ends)]),
        ],
      };
    }
    case 2:
      return {
        actor,
        title: say('dialog_op_nft_withdraw'),
        rows: [
          post,
          row('dialog_op_nft_copy', copyOf(edition, 'dialog_op_nft_reserve')),
        ],
      };
    case 3:
      return {
        actor,
        title: say('dialog_op_nft_buy', pxsPrice(a.price)),
        rows: [
          post,
          row('dialog_op_nft_copy', copyOf(edition, 'dialog_op_nft_next')),
        ],
      };
    default: {
      // A copy, never the reserve, goes to someone else. Given to null, it's burned.
      if (!edition) throw new Unreadable();
      const to = account(a.to);
      if (to === actor) throw new Unreadable();
      return to === 'null'
        ? {
            actor,
            title: say('dialog_op_nft_burn'),
            rows: [post, row('dialog_op_nft_copy', String(edition))],
            warning: say('dialog_op_nft_burn_warning'),
          }
        : {
            actor,
            title: say('dialog_op_nft_give'),
            rows: [
              post,
              row('dialog_op_nft_copy', String(edition)),
              row('dialog_to', handle(to)),
            ],
          };
    }
  }
};

// What each operation does, by the name the chain gives it. Anything else isn't understood.
const describers = (
  toPower?: ToPower,
): Record<string, (v: Fields) => Described> => {
  const power = (value: unknown) => {
    const amount = vests(value);
    return toPower ? `${amount} (≈ ${toPower(amount)})` : amount;
  };
  return {
    vote: (v) => {
      const weight = whole(v.weight, -FULL_STRENGTH, FULL_STRENGTH);
      const strength = percent(Math.abs(weight));
      return {
        actor: account(v.voter),
        title:
          weight > 0
            ? say('dialog_op_like', strength)
            : weight < 0
            ? say('dialog_op_downvote', strength)
            : say('dialog_op_unvote'),
        rows: [row('dialog_op_post', postOf(v.author, v.permlink))],
      };
    },
    comment: (v) => {
      const isReply = string(v.parent_author) !== '';
      const body = shown(
        string(v.body).replace(PICTURE, say('dialog_op_picture')),
        BODY_PREVIEW,
      );
      const where = shown(v.parent_permlink);
      return {
        actor: account(v.author),
        title: say(isReply ? 'dialog_op_reply' : 'dialog_op_publish'),
        rows: [
          ...(isReply
            ? [row('dialog_op_reply_to', postOf(v.parent_author, where))]
            : where.startsWith('portal-')
            ? [row('dialog_op_portal', where)]
            : []),
          ...(string(v.title) ? [row('dialog_title', shown(v.title))] : []),
          ...(body ? [row('dialog_op_text', body)] : []),
          row('dialog_op_address', shown(v.permlink)),
        ],
      };
    },
    comment_options: (v) => {
      const payout = liquid(v.max_accepted_payout);
      const pxsShare = whole(v.percent_pxs, 0, FULL_STRENGTH);
      const shares = list(v.extensions).flatMap((extension) => {
        const [kind, details] = list(extension);
        if (kind !== 0) throw new Unreadable();
        return list(fields(details).beneficiaries).map((beneficiary) => {
          const b = fields(beneficiary);
          return row(
            'dialog_op_shares',
            say(
              'dialog_op_share',
              percent(whole(b.weight, 1, FULL_STRENGTH)),
              handle(b.account),
            ),
          );
        });
      });
      return {
        actor: account(v.author),
        title: say('dialog_op_rewards'),
        rows: [
          row('dialog_op_post', postOf(v.author, v.permlink)),
          ...shares,
          ...(isZero(payout)
            ? [row('dialog_op_payout', say('dialog_op_payout_declined'))]
            : payout !== DEFAULT_MAX_PAYOUT
            ? [row('dialog_op_payout', payout)]
            : []),
          ...(pxsShare !== FULL_STRENGTH
            ? [row('dialog_op_pxs_share', percent(pxsShare))]
            : []),
          ...(flag(v.allow_votes)
            ? []
            : [row('dialog_op_likes', say('dialog_op_off'))]),
          ...(flag(v.allow_curation_rewards)
            ? []
            : [row('dialog_op_curation', say('dialog_op_off'))]),
        ],
      };
    },
    delete_comment: (v) => ({
      actor: account(v.author),
      title: say('dialog_op_delete_post'),
      rows: [row('dialog_op_post', postOf(v.author, v.permlink))],
    }),
    custom_json: customJson,
    transfer: (v) => ({
      actor: account(v.from),
      title: say('dialog_op_send', anyAsset(v.amount)),
      rows: [row('dialog_to', handle(v.to)), ...memoRow(v.memo)],
    }),
    recurrent_transfer: (v) => {
      const amount = liquid(v.amount);
      none(v.extensions);
      const rows = [row('dialog_to', handle(v.to))];
      if (isZero(amount)) {
        return {
          actor: account(v.from),
          title: say('dialog_op_recurring_cancel'),
          rows,
        };
      }
      return {
        actor: account(v.from),
        title: say('dialog_op_send', amount),
        rows: [
          ...rows,
          row(
            'dialog_op_repeats',
            say(
              'dialog_op_repeats_value',
              String(whole(v.recurrence, 1)),
              String(whole(v.executions, 1)),
            ),
          ),
          ...memoRow(v.memo),
        ],
      };
    },
    nft: nftOperation,
    transfer_to_vesting: (v) => ({
      actor: account(v.from),
      title: say('dialog_op_power_up', liquid(v.amount)),
      rows: v.to === '' ? [] : toRow(account(v.from), account(v.to)),
    }),
    withdraw_vesting: (v) => {
      const amount = vests(v.vesting_shares);
      return {
        actor: account(v.account),
        title: say(
          isZero(amount) ? 'dialog_op_stop_power_down' : 'dialog_op_power_down',
        ),
        rows: isZero(amount) ? [] : [row('dialog_amount', power(amount))],
      };
    },
    delegate_vesting_shares: (v) => {
      const amount = vests(v.vesting_shares);
      return {
        actor: account(v.delegator),
        title: say(
          isZero(amount) ? 'dialog_op_undelegate' : 'dialog_op_delegate',
        ),
        rows: [
          row('dialog_to', handle(v.delegatee)),
          ...(isZero(amount) ? [] : [row('dialog_amount', power(amount))]),
        ],
      };
    },
    set_withdraw_vesting_route: (v) => {
      const share = whole(v.percent, 0, FULL_STRENGTH);
      return {
        actor: account(v.from_account),
        title: say(share ? 'dialog_op_route' : 'dialog_op_route_stop'),
        rows: [
          row('dialog_to', handle(v.to_account)),
          ...(share ? [row('dialog_op_power_downs', percent(share))] : []),
          ...(share && flag(v.auto_vest)
            ? [row('dialog_op_arrives_as', say('dialog_op_arrives_as_power'))]
            : []),
        ],
        ...(share ? { warning: say('dialog_op_route_warning') } : {}),
      };
    },
    transfer_to_savings: (v) => ({
      actor: account(v.from),
      title: say('dialog_op_to_savings', liquid(v.amount)),
      rows: [...toRow(account(v.from), account(v.to)), ...memoRow(v.memo)],
    }),
    transfer_from_savings: (v) => ({
      actor: account(v.from),
      title: say('dialog_op_from_savings', liquid(v.amount)),
      rows: [...toRow(account(v.from), account(v.to)), ...memoRow(v.memo)],
    }),
    cancel_transfer_from_savings: (v) => ({
      actor: account(v.from),
      title: say('dialog_op_cancel_savings'),
      rows: [row('dialog_op_request', String(whole(v.request_id)))],
    }),
    convert: (v) => ({
      actor: account(v.owner),
      title: say('dialog_op_convert', liquid(v.amount)),
    }),
    collateralized_convert: (v) => ({
      actor: account(v.owner),
      title: say('dialog_op_convert_collateral', liquid(v.amount)),
    }),
    limit_order_create: (v) => ({
      actor: account(v.owner),
      title: say('dialog_op_offer', liquid(v.amount_to_sell)),
      rows: [
        row('dialog_op_at_least', liquid(v.min_to_receive)),
        row('dialog_op_expires', shown(v.expiration)),
      ],
    }),
    limit_order_cancel: (v) => ({
      actor: account(v.owner),
      title: say('dialog_op_cancel_order', String(whole(v.orderid))),
    }),
    claim_reward_balance: (v) => ({
      actor: account(v.account),
      title: say('dialog_op_claim_rewards'),
      rows: [
        row('dialog_op_rewards_pixa', liquid(v.reward_pixa)),
        row('dialog_op_rewards_pxs', liquid(v.reward_pxs)),
        row('dialog_op_rewards_power', power(v.reward_vests)),
      ],
    }),
    account_witness_vote: (v) => ({
      actor: account(v.account),
      title: say(
        flag(v.approve) ? 'dialog_op_witness_vote' : 'dialog_op_witness_unvote',
        handle(v.witness),
      ),
    }),
    account_witness_proxy: (v) => ({
      actor: account(v.account),
      title:
        string(v.proxy) === ''
          ? say('dialog_op_proxy_clear')
          : say('dialog_op_proxy', handle(v.proxy)),
    }),
    update_proposal_votes: (v) => {
      none(v.extensions);
      const ids = list(v.proposal_ids).map((id) => String(whole(id)));
      if (!ids.length) throw new Unreadable();
      return {
        actor: account(v.voter),
        title: say(
          flag(v.approve)
            ? 'dialog_op_proposal_vote'
            : 'dialog_op_proposal_unvote',
          ids.join(', '),
        ),
      };
    },
    create_proposal: (v) => {
      none(v.extensions);
      return {
        actor: account(v.creator),
        title: say('dialog_op_proposal_create'),
        rows: [
          row('dialog_op_subject', shown(v.subject)),
          row('dialog_op_pays', handle(v.receiver)),
          row('dialog_op_per_day', liquid(v.daily_pay)),
          row('dialog_op_starts', shown(v.start_date)),
          row('dialog_op_ends', shown(v.end_date)),
          row('dialog_op_address', shown(v.permlink)),
        ],
      };
    },
    update_proposal: (v) => {
      // The one thing an update can carry besides these is a new end date.
      const ends = list(v.extensions).map((extension) => {
        const [kind, details] = list(extension);
        if (kind !== 1) throw new Unreadable();
        return row('dialog_op_ends', shown(fields(details).end_date));
      });
      return {
        actor: account(v.creator),
        title: say('dialog_op_proposal_update', String(whole(v.proposal_id))),
        rows: [
          row('dialog_op_subject', shown(v.subject)),
          row('dialog_op_per_day', liquid(v.daily_pay)),
          row('dialog_op_address', shown(v.permlink)),
          ...ends,
        ],
      };
    },
    remove_proposal: (v) => {
      none(v.extensions);
      const ids = list(v.proposal_ids).map((id) => String(whole(id)));
      if (!ids.length) throw new Unreadable();
      return {
        actor: account(v.proposal_owner),
        title: say('dialog_op_proposal_remove', ids.join(', ')),
      };
    },
    claim_account: (v) => {
      none(v.extensions);
      return {
        actor: account(v.creator),
        title: say('dialog_op_claim_ticket'),
        rows: [row('dialog_op_fee', liquid(v.fee))],
      };
    },
    create_claimed_account: (v) => createAccount(v),
    account_create: (v) => createAccount(v, liquid(v.fee)),
    account_update: accountUpdate,
    account_update2: accountUpdate,
    witness_update: (v) => {
      const key = string(v.block_signing_key);
      const props = fields(v.props);
      const paid = [
        row('dialog_op_fee', liquid(v.fee)),
        row('dialog_op_account_fee', liquid(props.account_creation_fee)),
        row('dialog_op_block_size', String(whole(props.maximum_block_size))),
        row('dialog_op_interest', percent(whole(props.pxs_interest_rate))),
      ];
      if (NULL_SIGNING_KEY.test(key)) {
        return {
          actor: account(v.owner),
          title: say('dialog_op_witness_stop'),
          rows: paid,
        };
      }
      return {
        actor: account(v.owner),
        title: say('dialog_op_witness_update'),
        rows: [
          row('dialog_op_signing_key', matching(PUBLIC_KEY, key)),
          row('dialog_op_url', shown(v.url)),
          ...paid,
        ],
      };
    },
    feed_publish: (v) => {
      const rate = fields(v.exchange_rate);
      return {
        actor: account(v.publisher),
        title: say('dialog_op_feed'),
        rows: [
          row(
            'dialog_op_rate',
            `${liquid(rate.base)} = ${liquid(rate.quote)}`,
          ),
        ],
      };
    },
  };
};

const notUnderstood = (name: unknown): OperationSummary => ({
  title: say('dialog_op_unknown'),
  rows:
    typeof name === 'string' && OPERATION_NAME.test(name)
      ? [row('dialog_op_type', name)]
      : [],
  warning: say('dialog_op_unknown_warning'),
  understood: false,
});

const describeOperation = (
  operation: unknown,
  table: Record<string, (v: Fields) => Described>,
  signer?: string,
): OperationSummary => {
  const name = Array.isArray(operation) ? operation[0] : undefined;
  try {
    const [, value] = list(operation);
    if (
      typeof name !== 'string' ||
      !Object.prototype.hasOwnProperty.call(table, name)
    )
      throw new Unreadable();
    const { actor, title, rows = [], warning } = table[name](fields(value));
    return {
      title,
      // A request made as one account can act for another, as a portal's controller does.
      rows: [
        ...(signer && actor !== signer ? [row('dialog_op_as', `@${actor}`)] : []),
        ...rows,
      ],
      ...(warning ? { warning } : {}),
      understood: true,
      actor,
    };
  } catch (error) {
    if (error instanceof Unreadable) return notUnderstood(name);
    throw error;
  }
};

/** One summary per operation, in order. A request with no readable operations is one not-understood summary. */
export const describeOperations = (
  operations: unknown,
  signer?: string,
  toPower?: ToPower,
): OperationSummary[] => {
  if (!Array.isArray(operations) || !operations.length) {
    return [notUnderstood(undefined)];
  }
  const table = describers(toPower);
  return operations.map((operation) =>
    describeOperation(operation, table, signer),
  );
};

export const understandsAll = (operations: unknown, signer?: string) =>
  describeOperations(operations, signer).every(
    (summary) => summary.understood,
  );
