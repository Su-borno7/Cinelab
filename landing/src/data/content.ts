export type Poster = {
  id: string;
  title: string;
  year: number;
  genre: string;
  category: "movies" | "series" | "anime" | "family";
  categoryLabel: string;
  rating: number;
  quality: string;
  img: string;
  duration: string;
};

export const posters: Poster[] = [
  {
    id: "nebula",
    title: "Nebula Drift",
    year: 2025,
    genre: "Sci-Fi Epic",
    category: "movies",
    categoryLabel: "Movie",
    rating: 8.9,
    quality: "4K HDR",
    img: "posters/nebula.jpg",
    duration: "2h 24m",
  },
  {
    id: "dragon",
    title: "Dragon Realm",
    year: 2024,
    genre: "Fantasy Saga",
    category: "series",
    categoryLabel: "Series · S3",
    rating: 9.2,
    quality: "4K",
    img: "posters/dragon.jpg",
    duration: "3 Seasons",
  },
  {
    id: "cyber",
    title: "Midnight Circuit",
    year: 2025,
    genre: "Neo-Noir Thriller",
    category: "movies",
    categoryLabel: "Movie",
    rating: 8.4,
    quality: "4K HDR",
    img: "posters/cyber.jpg",
    duration: "1h 58m",
  },
  {
    id: "anime",
    title: "Spirit Blade",
    year: 2024,
    genre: "Anime Adventure",
    category: "anime",
    categoryLabel: "Anime",
    rating: 9.0,
    quality: "1080p",
    img: "posters/anime.jpg",
    duration: "24 Episodes",
  },
  {
    id: "romance",
    title: "Golden Hour",
    year: 2023,
    genre: "Romantic Drama",
    category: "movies",
    categoryLabel: "Movie",
    rating: 8.1,
    quality: "4K",
    img: "posters/romance.jpg",
    duration: "2h 05m",
  },
  {
    id: "horror",
    title: "The Hollow House",
    year: 2025,
    genre: "Gothic Horror",
    category: "movies",
    categoryLabel: "Movie",
    rating: 7.9,
    quality: "4K HDR",
    img: "posters/horror.jpg",
    duration: "1h 47m",
  },
  {
    id: "heist",
    title: "The Last Heist",
    year: 2024,
    genre: "Action Crime",
    category: "series",
    categoryLabel: "Series · S1",
    rating: 8.7,
    quality: "4K",
    img: "posters/heist.jpg",
    duration: "2 Seasons",
  },
  {
    id: "ocean",
    title: "Deep Blue World",
    year: 2025,
    genre: "Nature Documentary",
    category: "series",
    categoryLabel: "Docuseries",
    rating: 9.4,
    quality: "4K HDR",
    img: "posters/ocean.jpg",
    duration: "6 Episodes",
  },
  {
    id: "kids",
    title: "Wonder Grove",
    year: 2024,
    genre: "Family Animation",
    category: "family",
    categoryLabel: "Family",
    rating: 8.8,
    quality: "4K",
    img: "posters/kids.jpg",
    duration: "1h 36m",
  },
];

export const stats = [
  { value: 0, suffix: "", label: "Ads, trackers & telemetry", decimals: 0 },
  { value: 4928, suffix: "+", label: "Extensions catalogued", decimals: 0 },
  { value: 87, suffix: "", label: "Language hubs", decimals: 0 },
  { value: 100, suffix: "%", label: "Open source (GPL-3.0)", decimals: 0 },
];

export const testimonials = [
  {
    quote:
      "I cancelled three subscriptions the week I found Cinelab. Everything my family watches lives in one gorgeous app now — and it costs me nothing.",
    name: "Sarah Mitchell",
    role: "Film lover, 62 · Chicago",
    initials: "SM",
    hue: "from-violet-500 to-fuchsia-500",
  },
  {
    quote:
      "The Bangla and Hindi hubs are unreal. My parents finally have one app they can actually use, with subtitles that just work.",
    name: "Arif Rahman",
    role: "Viewer · Dhaka",
    initials: "AR",
    hue: "from-sky-500 to-violet-500",
  },
  {
    quote:
      "As an anime fan, the extension ecosystem is a superpower. New sources in two taps, zero ads interrupting the good parts.",
    name: "Kenji Watanabe",
    role: "Anime fan, 19 · Osaka",
    initials: "KW",
    hue: "from-fuchsia-500 to-rose-500",
  },
  {
    quote:
      "Movie night used to mean juggling four apps and four bills. Now the kids ask for 'the purple app' — Wonder Grove on repeat.",
    name: "Priya Sharma",
    role: "Mom of three · Mumbai",
    initials: "PS",
    hue: "from-amber-500 to-rose-500",
  },
  {
    quote:
      "Open source, no account, no telemetry — I audited the code myself. This is how streaming software should respect its users.",
    name: "Jonas Weber",
    role: "Software engineer · Berlin",
    initials: "JW",
    hue: "from-emerald-500 to-sky-500",
  },
  {
    quote:
      "It runs beautifully on my old laptop and my phone picks up right where I left off. It genuinely feels like a $20-a-month product.",
    name: "Lucía Fernández",
    role: "Student, 24 · Madrid",
    initials: "LF",
    hue: "from-violet-500 to-sky-400",
  },
];

export const faqs = [
  {
    q: "Is Cinelab really free? What's the catch?",
    a: "There is no catch. Cinelab is free and open-source software, built and maintained by a community. There is no premium tier, no locked features and no trial countdown — every feature is available to everyone, forever. The project is sustained by voluntary donations and contributors, never by ads or your data.",
  },
  {
    q: "Do I need to create an account?",
    a: "No. There is no sign-up, no email wall and no login. Download the app, add the content sources you like, and start watching. Your library, history and progress live only on your device — there's no server collecting them.",
  },
  {
    q: "Which devices can I watch on?",
    a: "Cinelab runs on Android phones and tablets (Android 7.0+), Windows 10/11 PCs, and Linux via AppImage. The interface is designed to feel native on every screen, from a pocket-sized phone to a living-room display.",
  },
  {
    q: "Where does the content come from?",
    a: "Cinelab ships as a clean, empty cinema. With a couple of taps you can add community-built extension repositories — including curated Bangla, English and Hindi hubs — which plug movies, series and anime sources directly into the app. You're always in control of which sources you install.",
  },
  {
    q: "Are there ads or trackers?",
    a: "None. Zero ads, zero pop-ups, zero analytics, zero telemetry. Cinelab doesn't phone home, doesn't profile you and doesn't sell anything about you. The code is public, so anyone can verify that claim.",
  },
  {
    q: "Can I watch offline and with subtitles?",
    a: "Yes. Save titles for offline viewing on flights, commutes and low-signal days, and choose from subtitle tracks in 30+ languages — including Bangla, Hindi and English hubs curated by the community.",
  },
];

export const navLinks = [
  { label: "Features", href: "#features" },
  { label: "Showcase", href: "#showcase" },
  { label: "Why Cinelab", href: "#why" },
  { label: "Reviews", href: "#reviews" },
  { label: "Pricing", href: "#pricing" },
  { label: "FAQ", href: "#faq" },
];
