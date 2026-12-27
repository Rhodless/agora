import { useMemo } from 'react';
import { useMessages } from 'use-intl';

// A short choice rather than all of Unicode: what people put on a problem at work.
// Names and search words are in messages/<locale>/emojis.json.
const WORK = {
  work: '📄 📝 📋 📌 📎 📁 🗂️ 🗓️ ⏰ ⏳ 📥 📤 ✉️ 📞 💬 📣 🧾 🖊️ 📚 📖',
  decision: '⚖️ 🏛️ 📜 🔏 🔒 🔑 🛡️ ♟️ 🎯 🧭 🤝 🗳️ ✅ ❌ ⚠️ 🚫 ❓ ❗ 💡 🔍',
  product: '💻 🖥️ 📱 ⌨️ 🤖 🧠 ⚙️ 🔧 🛠️ 🐛 🧪 🧩 🔌 🔗 💾 🗄️ ☁️ 📡 🚀 🏗️',
  money: '💶 💰 💳 🏦 📈 📉 📊 🧮 🏷️ 🛒 📦 💼 🏢 🌍 🌐 🪙 🏆 🥇 💎 🎁',
  people: '👤 👥 🧑‍⚖️ 🧑‍💼 🧑‍💻 🧑‍🎨 🧑‍🏫 🙋 👋 👍 👎 👏 🙏 💪 👀 😀 🤔 😬 😡 🥳',
  signs: '⭐ 🔥 ⚡ ✨ 🚨 🚩 🏁 🚧 🔴 🟠 🟡 🟢 🔵 🟣 ⚫ ⚪ 🔔 🔄 ♻️ 🎨',
  nature: '🌱 🌳 🍀 🌊 ☀️ 🌙 ❄️ ⛰️ 🦊 🦁 🐢 🐘 🦉 ☕ 🍕 🎵 🎬 📷 ✈️ 🏠',
};
// A conversation mostly needs faces and gestures.
const FACES =
  '😀 😄 😂 🙂 😉 😊 😍 😎 🤩 🥳 😅 😬 🙃 😐 😕 😮 😱 😢 😭 😤 😡 😴 🤯 🤨 🧐 🤫 🤝 👍 👎 👌 🤞 ✌️ 👏 🙌 🙏 💪 👋 🫡 🤷 👇 👉 👀 ❤️ 💔 🔥 💯 🎉 ✨';
const FREQUENT = '👍 ✅ 👀 ❤️ 🎯 🤔 ❌ 🚀';

const list = (chars: string) => chars.split(' ');
const problem = Object.entries(WORK).map(([key, chars]) => ({ key, chars: list(chars), shortcut: false }));
const faces = new Set(list(FACES));
export const EMOJI_SETS = {
  problem,
  chat: [
    { key: 'frequent', chars: list(FREQUENT), shortcut: true },
    { key: 'faces', chars: list(FACES), shortcut: false },
    ...problem.map((g) => ({ ...g, chars: g.chars.filter((c) => !faces.has(c)) })),
  ],
};

export interface Emoji {
  char: string;
  /** Short name, for the tooltip. */
  name: string;
  /** Name and other words people may search for. */
  words: string;
}
export interface EmojiGroup {
  group: string;
  items: Emoji[];
  /** Repeats emojis of other groups: hidden during a search. */
  shortcut: boolean;
}

/** Emojis to choose from, named in the reader's language. Call it from what the picker opens, not from its button. */
export function useEmojis(set: keyof typeof EMOJI_SETS = 'problem'): EmojiGroup[] {
  const { emojis } = useMessages();
  return useMemo(() => {
    const { groups, ...words } = emojis as { groups: Record<string, string> };
    return EMOJI_SETS[set].map(({ key, chars, shortcut }) => ({
      group: groups[key] ?? key,
      shortcut,
      items: chars.map((char) => {
        // "thumbs up, yes agree": the name, then the other words.
        const text = (words as Record<string, string>)[char] ?? char;
        return { char, name: text.replace(/,.*/, ''), words: text.replace(',', '') };
      }),
    }));
  }, [set, emojis]);
}
