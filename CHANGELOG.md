# Changelog

## 0.3.0

- **Convert follows Pixa's hardfork 32**, set for 31 December 2026 at 12:00 UTC and starting once enough witnesses are ready.
  From then an account converts at most PXS worth 5% of the Pixa Power it can use in any 7 days, so the wallet says how much
  can go now and stops you before a conversion Pixa would refuse. You're never paid more PIXA than the price gives as you ask,
  and PXS that aren't needed come back.
- Until it starts, the wallet warns you: a PXS conversion still waiting then isn't paid, and its PXS come back on the day it
  was due. Wallet history lists PXS that come back.

## 0.2.9

- **The wallet moves to another node by itself when the one it's using stops answering.** `api.pixagram.com` went down on 29
  December and the wallet couldn't open: it offered to switch, but only back to the same node. It now knows five, and leaves
  one that doesn't answer or has stopped following the chain, both in its own window and while a site is waiting for a
  signature. A transaction is still sent only once, to one node.
- Settings, Network node says which node is in use. Turn off Switch automatically and the wallet asks first, offering the
  others one at a time. If you added a node of your own, that's how it stays.
- When no node answers at all, the wallet says so and lets you try again, where it stayed on its loading screen.
- Pixdraft's longer runs, up to twenty wins, can be approved once.

## 0.2.8

- **Pixfield's new club orders can be approved once.** Which way a building goes now says the building and the way, the week's
  work says what it is, and an answer to something that came up says which one, where all three would have shown the raw data and
  asked every time.
- **Practice careers are read again.** Since 25 December a match day said its matches are played by newer rules, which the wallet
  took for something it didn't know. Any later rules are read from now on.
- More hours for a manager's day, bought in a league and used later, are read too.

## 0.2.7

- **Pixdraft can be approved once.** A ranked run or today's run now says who led it, the rounds won, the hearts left and the
  rounds played, where it would have shown the raw data and asked after every run.
- **Pixfray can be approved once.** A match says the hero, the result, the time, and the player's knockouts, helps and towers.
- A hero added to either game later is read without a new version of the wallet.

## 0.2.6

- **PixAce can be approved once.** A flight now says whose ship it was, the world, the wind, the score, the stars and the
  bolts won, a One Life run how many worlds it cleared, and work in the hangar which ship it's for. It used to show the raw
  data and ask after every flight.
- **PixKart can be approved once.** Races, time trials, cups, bosses, live races and battles say the kart, the track, the
  time and where you finished, and work in the workshop which kart it's for.
- **Pixfield's fantasy fives can be approved once,** apart from league moves: who's in each place, the captain, and which
  round of which league it's for.
- A world, a track, a hero or a new set of rules added to PixAce or PixKart later is read without a new version of the
  wallet. Buying a part with PIXA is a transfer, so it's still asked about every time.

## 0.2.5

- **Pixfield's training sessions, words and the physio can be approved once.** A manager now has hours of their own to
  spend: a training session played by hand with one player, a word with them, or the physio. In a league each says who
  it's for and what it is, and a match day from a career of one's own counts them. They used to show the raw data and
  ask every time.
- A Pixfield match day also reads when it says its matches are played by the game's newest rules from then on.

## 0.2.4

- **Pixfield's shared leagues can be approved once.** Each move a manager makes in a league now says what it does:
  taking charge of a club, naming it, handing in the team, leaving, a bid, an answer to an offer, a contract, training,
  a building, the ground's look, the kits and crest, something paid for being used, and arranging, accepting, turning
  down or calling off a friendly, with the club, the player, the fee or the day it's about. It used to show the raw
  data and ask every time.
- A Pixfield match day that changes the club's kits and crest now reads too, where it used to show the raw data.

## 0.2.3

- **Pixa's NFTs can be signed.** From Pixa's hardfork 31, a post can be minted as numbered copies and each copy offered,
  bought, given or burned. The wallet now signs all of it and says what each does: minting names the copies, the resale
  royalty, the license and the fee that's burned, and warns that the post can't be edited or deleted afterwards; an offer
  or a purchase says its price in PXS and which copy, or the next from the author's reserve; a gift names who gets it.
  These need the active key, so they're asked about every time.

## 0.2.2

- **Pixfield's match days can be approved once.** When Pixtopia puts a Pixfield career on Pixa, the wallet now says
  what the match day holds: the career, the club it began at, how many times Continue was pressed, the matches watched
  and the changes made in them, the matches played for the result, and each kind of order given (team, tactics, bids,
  contracts, buildings and the rest). It used to show the raw data and ask every time.

## 0.2.1

- Pixholm crew reviews now show officer appointments and removals, declarations of war, peace offers and withdrawals,
  and the ships sent to the next battle.
- Mission reviews show each sprite’s weapon, pack and team, supplies for the squad, and all three destinations.
  Squads of up to six and hand-ins from all eight mission engines are read.
- The wallet names permanent sprite knacks, shows the 30 minutes of sand spent on healing, and gives the price and
  quantity when buying mission gear or supplies with Renown.

## 0.2.0

- **Season 2's Pixholm moves can be approved once.** Sending a squad on a mission, handing in each part of it, and
  sending ships to stand watch at a harbour of the world map or to take one at the next tide used to show a warning and
  ask every time, even after "Don't ask again". Each now says what it is: the mission and how many go, who's the guard
  or the medic, which part is handed in and how long it was played, and which harbour, named as the map names it.
- **Season 2's Renown shop is read.** Buying Snowdrop flowers, the Orchid crystal or Firefly glow, a Holly crown, Monocle,
  Snow cape or Night cape, or a backdrop, frame or name colour for your avatar, and wearing any of them, says what it is.
- **The lodge's last five camps are read.** Raiding or scouting Gale Narrows, Hollow Tor, Bellwether Cay, Ironclad Reach
  and Reaver Bastion no longer asks every time.
- **The rest of Pixholm's newer moves are read too.** Renaming a crew, the Storm Front's raids and what its sky shards
  buy (the storm crown among them), a spar, lighting your Beacon against the Eclipse leviathan and striking it, and its
  trail and emblem mark.

## 0.1.9

- **Pixholm's new buildings and Season 2's looks are read.** The observatory, the explorers' lodge and the glasshouse,
  rearranging your island, a second study, the lodge's first five camps, and Season 2's emblems, banners and garages
  each say what they are, and "Don't ask again" covers them. So do Pixtopia's World map pins.

## 0.1.8

- **Pixholm's newest moves can be approved once.** Fishing, picking up a lost thing, watering a neighbour's flowers, opening
  a lucky cloud, catching, planting, picking and pulling up sky seeds, spending Renown, taking a friend's quest, dressing
  a sprite, building or moving onto your sky garden, and giving one cottage a look of its own (a friend's house among
  them) used to show a warning and ask every time. Each now says what it is, naming the seed, the friend, what Renown
  buys and what a sprite will wear, and "Don't ask again" covers it.

## 0.1.7

- **Every Pixholm move the game makes can be approved once.** Hunting, every order in a battle you steer (sending craft
  in, fighting by your plan, calling them home, and telling crews of rank what to go for or to go all out), changing your
  emblem and naming a sprite used to show a warning and ask every time. Each now says what it is, and "Don't ask again"
  covers it.
- **Crew calls say what they are.** Calling your crew for help or to the great hunt reads as just that, and can be
  approved once on its own.

## 0.1.6

- **More Pixholm moves can be approved once.** Hurrying with sand, which the game's Hurry button now uses, used to show a
  warning and ask every time. So did turning something, naming your island, wearing a look, building something facing a
  way, and resting, swapping or changing the kind of a sprite. Each now says what it is, and "Don't ask again" covers it.

## 0.1.5

- **It stays unlocked until you lock it.** The wallet now stays unlocked until you lock it or close every browser window.
  It used to lock after 10 idle minutes, which asked for your password again and again. Approving a request doesn't ask
  for the password, so if anyone else uses your computer, choose a timer under Settings, then Advanced settings, then Auto
  lock. The descriptions there now say what each does: idle means your whole computer, and it locks when the screen does.
- **Pixholm moves and lending RC say what they are.** A move in Pixtopia's island game reads as "Build a lantern" or
  "Send a raid on Driftwood Camp", and lending RC names who and how much. They used to show a warning and the raw
  transaction, and couldn't be approved in advance.
- **"Don't ask again" says what it covers.** It now reads "Don't ask again for likes from @you on pixtopia.net". It used
  to say "sign transaction requests", which sounded like everything, though it only ever covered the one kind you saw.
- **Replies can be approved in advance.** A post or reply that shares its rewards can be, but only with exactly the
  shares you approved, and only when your node says it's being posted. Any other split asks again, and so does a post your
  node says is already out.
- **Likes and downvotes are approved apart.** Approving likes no longer covers downvotes or taking a vote back. Each asks
  until you approve it on its own.
- **A site asking again works.** If a site sent a new request while a window was open, the new window couldn't sign, and
  the one after it was blank. The newest request now signs, and one replaced from another tab is told it was cancelled. A
  page that asked twice at once heard that both were set aside, though the newer one could still be approved; now only
  the older is. And a request that's been cancelled can't be approved afterwards.
- Closing every browser window locks the wallet in Firefox too. It only did in Chrome.
- A portal action named after one of JavaScript's built-in properties broke the window. It now shows a warning.

## 0.1.4

- **Values were about six times too low.** The wallet counted 1 PXS as 1 US dollar. Pixa's price feed sets 1 PXS to one US
  Big Mac, by The Economist's index, which is $6.22 right now, so your value and PIXA's price now start from that. These
  numbers are only ever shown: nothing that gets signed comes from them, and your balances haven't changed.
- **One more request, for everyone.** To keep that price current, the wallet reads it from The Economist's data on GitHub, at
  most once a week. GitHub sees your IP address and nothing else. Until it has read one, or if it can't, the wallet uses the
  price it shipped with.

## 0.1.3

- **Lent and received, apart.** The home screen's Pixa Power column now shows what you've lent and what you've received on
  their own lines. It used to show one number, the difference between them, which looked like the amount you'd delegated.
- **Nothing gets squashed.** When the home screen runs out of room, it now scrolls instead of flattening what's on it.

## 0.1.2

Pixtopia Keychain is now PIXA Keychain. It's the same wallet: your accounts, settings and `window.pixa_keychain` are
unchanged.

- **Your value in your currency.** Choose from 30 currencies under Settings, then Preferences, then Currency. US dollars need
  nothing from anyone. For any other currency the wallet gets exchange rates from frankfurter.dev, which sees your IP address
  and nothing else. These are rough: 1 PXS is taken as 1 US dollar, as the chain's own price feed does.
- **PIXA's price.** The home screen shows what the price feed says 1 PIXA is worth, in your currency.
- **A new home screen.** Your value drawn in pixels, a bar showing what your account is made of, your three balances side by
  side, and Send on its own. A full vote's worth moved to the Voting mana tooltip.

## 0.1.1

The first public release. Everything here came from a review before opening the source.

### Security

- A site could hide a transaction inside a request to sign a message. Messages are now signed as the text you read, and
  text that could be signed into a transaction is refused.
- A site could ask for an authority with a weight of 0, and approving it granted full control. Weights are now checked.
- Authority changes now show the whole result, with weights and the threshold, and sign exactly that. Only the role you
  approved is touched, and a change that would leave nobody able to use it is refused.
- "Don't ask again" was too wide: approving one transaction approved any other from that site, unreadable ones included,
  and approving the posting key let a site read memos. It now covers one kind of request or set of operations, with the
  posting key only.
- A post's request could send its rewards to someone else without showing it. They're now in the review, every time.
- Answers went to every frame in a tab, so an embedded site could read them. They now go only to the document that asked.
- A number too big for its type, a date that doesn't exist or a key left empty could be signed as something other than
  what the review showed. Those are now refused, or treated as left out.
- A site could choose which of your saved nodes answered a request. It can't any more.
- Approvals went by hostname, so one site's on `localhost:3000` also covered `localhost:8000`. They now include the port.
- A setup window left open could replace a wallet set up elsewhere, and accounts that couldn't be read were treated as none,
  so saving could lose them. Both are refused now.
- The wallet could contact the default node when yours stopped answering, even with automatic switching off. It now asks
  first, and automatic switching is off unless you turn it on.
- A site asking to verify a key could have the wallet decrypt a private memo copied from the chain, without showing it. The
  message is now shown before you agree to share it.
- A public key longer than a key could spill into the fields after it, so a signature could cover something else. Keys are
  now checked fully. Reviews of new accounts also show who gets active and posting control, not just the owner.
- A site could ask the wallet to encrypt to, or read a message from, something that isn't a real key, which can leak a
  private key a little at a time. Memos now check every key first.
- Reviews now show a new account's and a witness's full settings, a proposal's new end date, and that a power down route
  arrives as power.
- If two sites asked at once, approving one could answer the other. The approved request now decides whose keys sign and who
  hears back.
- A master password or a backup file could bring in a key that's also the account's owner key. A master password is now
  refused, as a key is, and a backup is added without it.
- Savings memos marked as encrypted went out as plain text. They're now encrypted.
- A site's keys could be saved under an empty password if the wallet was locked when it asked to add them. They now wait
  for the password.
- The wallet now locks after 10 idle minutes unless you choose otherwise. It used to stay unlocked until the browser closed.

### Fixed

- Closing the window after approving a transfer, or a page asking for something else while it's being sent, no longer
  reports it as cancelled while it goes through. Trying again could have sent it twice. A new request now gets `busy` until
  the last one has finished.
- Pressing Confirm twice can no longer send a transfer twice.
- Changing your password saves your accounts under it first. Closing the popup straight afterwards could have locked you out.
- Putting back withdrawal routes takes old ones away first, and says so if it fails instead of reporting success.
- Closing the unlock window now tells the site.
- Adding a second key to an authority no longer fails on key order.
- `requestEncodeWithKeys` uses the key it asked for.
- Your balance counts what's still locked in market orders, not the orders' original size.
- Wallet windows left open now pick up what others save. An old window could have saved its list over newer keys. Logging out
  in one window locks them all. Deleting an account works from what's saved at that moment, and deleting the last one really
  removes its keys.
- `requestAddAccount` checks a memo key against the account.
- Every request a site makes now gets an answer, even if something goes wrong unexpectedly.
- An incoming delegation no longer offers Edit and Delete, which acted on your own outgoing one instead.
- Proposal IDs, authorities and who a custom_json needs can be listed in any order. A small power down still shows, with its cancel button.

### Added

- Each release's zip lists the licenses of everything bundled into it, and can be checked against its source.

## 0.1.0

The first version, submitted to the Chrome Web Store. A port of Hive Keychain to Pixa, with Pixtopia's look, sign requests
in plain words, and automatic account tickets.
