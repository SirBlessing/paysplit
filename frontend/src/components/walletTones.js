// Wallet accent colours (the "Accent Color" choice when creating a wallet).
export const WALLET_TONES = {
  green: { bg: 'linear-gradient(90deg, #e6f7ec, #f6fcf8)', icon: '#1fa35a' },
  orange: { bg: 'linear-gradient(90deg, #fdebe4, #fff7f4)', icon: '#f25a2a' },
  purple: { bg: 'linear-gradient(90deg, #efe8fd, #f9f6ff)', icon: '#7c4dff' },
  blue: { bg: 'linear-gradient(90deg, #e3f1fd, #f4f9fe)', icon: '#1877c3' },
  black: { bg: 'linear-gradient(90deg, #e9edf2, #f6f8fa)', icon: '#0b0f14' },
  red: { bg: 'linear-gradient(90deg, #fdeaea, #fff6f6)', icon: '#d92d20' },
};
export const toneOfWallet = (color) => WALLET_TONES[color] || WALLET_TONES.green;
