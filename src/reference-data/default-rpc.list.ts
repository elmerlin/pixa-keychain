import { Rpc } from 'src/interfaces/rpc.interface';

// The first is where a new wallet starts. The rest are tried in this order when the node in use stops answering, so
// the steadiest come first. Only nodes that follow Pixa past hardfork 31 belong here: an older one still answers, but
// what's sent through it never reaches a block.
export const DefaultRpcs: Rpc[] = [
  { uri: 'https://api.pixagram.com', testnet: false },
  { uri: 'https://api.pixtopia.net', testnet: false },
  { uri: 'https://whaleapi.net', testnet: false },
  { uri: 'https://boitata.quest', testnet: false },
  { uri: 'https://merlion.surf', testnet: false },
];
