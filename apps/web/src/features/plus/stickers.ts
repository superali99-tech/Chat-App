/**
 * Sticker packs that come with the app (public/stickers). The artwork is Microsoft's Fluent Emoji 3D,
 * MIT licence (public/stickers/LICENSE-fluent-emoji.txt). "Verda Basics" is free, the others need Verda Plus.
 */
export interface StickerPack {
  id: string;
  name: string;
  description: string;
  premium: boolean;
  stickers: string[];
}

export const STICKER_PACKS: StickerPack[] = [
  {
    id: 'basics',
    name: 'Verda Basics',
    description: 'Für jeden Tag – kostenlos',
    premium: false,
    stickers: ['grinning', 'joy', 'heart-eyes', 'thumbs-up', 'red-heart', 'party-popper', 'waving', 'folded-hands', 'fire', 'clapping', 'thinking', 'sleeping'],
  },
  {
    id: 'animals',
    name: 'Tierisch gut',
    description: 'Katze, Panda, Einhorn und Freunde',
    premium: true,
    stickers: ['cat', 'dog', 'panda', 'fox', 'unicorn', 'koala', 'penguin', 'frog', 'lion', 'see-no-evil', 'hamster', 'owl'],
  },
  {
    id: 'party',
    name: 'Party',
    description: 'Zum Feiern, Gratulieren und Anstoßen',
    premium: true,
    stickers: ['partying', 'cake', 'gift', 'balloon', 'confetti', 'cheers', 'sparkles', 'trophy', 'crown', 'fireworks', 'star-struck', 'champagne'],
  },
  {
    id: 'love',
    name: 'Liebe',
    description: 'Herzen, Küsse und Rosen',
    premium: true,
    stickers: ['hearts-face', 'kiss', 'sparkling-heart', 'heart-arrow', 'two-hearts', 'love-letter', 'rose', 'kiss-mark', 'heart-fire', 'revolving-hearts', 'teddy', 'ring'],
  },
  {
    id: 'food',
    name: 'Lecker',
    description: 'Pizza, Kaffee, Sushi und mehr',
    premium: true,
    stickers: ['pizza', 'burger', 'donut', 'coffee', 'ice-cream', 'taco', 'sushi', 'croissant', 'strawberry', 'avocado', 'popcorn', 'cookie'],
  },
  {
    id: 'moods',
    name: 'Gefühle',
    description: 'Für jede Stimmung das richtige Gesicht',
    premium: true,
    stickers: ['cool', 'mind-blown', 'pleading', 'eye-roll', 'zany', 'nerd', 'hug', 'shush', 'melting', 'salute', 'scream', 'upside-down'],
  },
  {
    id: 'travel',
    name: 'Unterwegs',
    description: 'Strand, Berge und große Reisen',
    premium: true,
    stickers: ['airplane', 'sunny-beach', 'palm', 'camping', 'mountain', 'car', 'globe', 'suitcase', 'ship', 'sun', 'camera', 'ferris-wheel'],
  },
  {
    id: 'fun',
    name: 'Sport & Spiel',
    description: 'Fußball, Musik, Zocken und Training',
    premium: true,
    stickers: ['soccer', 'basketball', 'medal', 'gamepad', 'guitar', 'headphones', 'dart', 'bicycle', 'microphone', 'dice', 'skateboard', 'muscle'],
  },
];

export const stickerUrl = (pack: string, name: string) => `/stickers/${pack}/${name}.webp`;

export const PREMIUM_STICKER_COUNT = STICKER_PACKS.filter((p) => p.premium).reduce((n, p) => n + p.stickers.length, 0);

/** a few premium stickers to show off Plus */
export const SHOWCASE = [stickerUrl('animals', 'unicorn'), stickerUrl('party', 'partying'), stickerUrl('love', 'heart-fire'), stickerUrl('food', 'pizza'), stickerUrl('moods', 'cool')];
