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
  { id: "dune-part-two", title: "Dune: Part Two", year: 2024, genre: "Sci-Fi Epic", category: "movies", categoryLabel: "Movie", rating: 8.5, quality: "4K HDR", img: "posters/dune-part-two.jpg", duration: "2h 46m" },
  { id: "oppenheimer", title: "Oppenheimer", year: 2023, genre: "History · Drama", category: "movies", categoryLabel: "Movie", rating: 8.4, quality: "4K", img: "posters/oppenheimer.jpg", duration: "3h 00m" },
  { id: "breaking-bad", title: "Breaking Bad", year: 2008, genre: "Crime · Drama", category: "series", categoryLabel: "Series", rating: 9.5, quality: "4K", img: "posters/breaking-bad.jpg", duration: "5 Seasons" },
  { id: "deadpool-and-wolverine", title: "Deadpool & Wolverine", year: 2024, genre: "Action · Comedy", category: "movies", categoryLabel: "Movie", rating: 8.0, quality: "4K", img: "posters/deadpool-and-wolverine.jpg", duration: "2h 8m" },
  { id: "stranger-things", title: "Stranger Things", year: 2016, genre: "Sci-Fi · Horror", category: "series", categoryLabel: "Series", rating: 8.7, quality: "4K HDR", img: "posters/stranger-things.jpg", duration: "5 Seasons" },
  { id: "one-piece", title: "One Piece", year: 1999, genre: "Pirate · Adventure", category: "anime", categoryLabel: "Anime", rating: 8.9, quality: "4K", img: "posters/one-piece.jpg", duration: "1,100+ Episodes" },
  { id: "gladiator-ii", title: "Gladiator II", year: 2024, genre: "Epic · War", category: "movies", categoryLabel: "Movie", rating: 7.4, quality: "4K", img: "posters/gladiator-ii.jpg", duration: "2h 28m" },
  { id: "sinners", title: "Sinners", year: 2025, genre: "Horror · Music", category: "movies", categoryLabel: "Movie", rating: 8.2, quality: "4K HDR", img: "posters/sinners.jpg", duration: "2h 17m" },
  { id: "wednesday", title: "Wednesday", year: 2022, genre: "Comedy · Horror", category: "series", categoryLabel: "Series", rating: 8.5, quality: "4K", img: "posters/wednesday.jpg", duration: "2 Seasons" },
  { id: "demon-slayer", title: "Demon Slayer: Kimetsu no Yaiba", year: 2019, genre: "Adventure · Dark Fantasy", category: "anime", categoryLabel: "Anime", rating: 8.7, quality: "4K", img: "posters/demon-slayer.jpg", duration: "5 Seasons" },
  { id: "pathaan", title: "Pathaan", year: 2023, genre: "Action · Spy", category: "movies", categoryLabel: "Movie", rating: 6.2, quality: "HD", img: "posters/pathaan.jpg", duration: "2h 26m" },
  { id: "jawan", title: "Jawan", year: 2023, genre: "Action · Thriller", category: "movies", categoryLabel: "Movie", rating: 7.1, quality: "HD", img: "posters/jawan.jpg", duration: "2h 49m" },
  { id: "jujutsu-kaisen", title: "Jujutsu Kaisen", year: 2020, genre: "Dark Fantasy", category: "anime", categoryLabel: "Anime", rating: 8.7, quality: "4K", img: "posters/jujutsu-kaisen.jpg", duration: "2 Seasons" },
  { id: "pushpa-2", title: "Pushpa 2: The Rule", year: 2024, genre: "Action · Crime", category: "movies", categoryLabel: "Movie", rating: 8.0, quality: "HD", img: "posters/pushpa-2.jpg", duration: "3h 21m" },
  { id: "kgf-chapter-2", title: "K.G.F: Chapter 2", year: 2022, genre: "Action · Crime", category: "movies", categoryLabel: "Movie", rating: 8.3, quality: "4K", img: "posters/kgf-chapter-2.jpg", duration: "2h 54m" },
  { id: "hawa", title: "Hawa", year: 2022, genre: "Romance · Monsoon", category: "movies", categoryLabel: "Movie", rating: 8.4, quality: "HD", img: "posters/hawa.jpg", duration: "2h 5m" },
  { id: "karnasubarner-guptodhon", title: "Karnasubarner Guptodhon", year: 2022, genre: "Mystery · Adventure", category: "movies", categoryLabel: "Movie", rating: 8.5, quality: "HD", img: "posters/karnasubarner-guptodhon.jpg", duration: "2h 17m" },
  { id: "priyotoma", title: "Priyotoma", year: 2023, genre: "Romance · Comedy", category: "movies", categoryLabel: "Movie", rating: 7.3, quality: "HD", img: "posters/priyotoma.jpg", duration: "2h 20m" },
  { id: "f1", title: "F1", year: 2025, genre: "Racing · Drama", category: "movies", categoryLabel: "Movie", rating: 8.1, quality: "4K", img: "posters/f1.jpg", duration: "2h 35m" },
  { id: "inside-out-2", title: "Inside Out 2", year: 2024, genre: "Animation · Family", category: "family", categoryLabel: "Family", rating: 7.8, quality: "4K", img: "posters/inside-out-2.jpg", duration: "1h 36m" },
  { id: "wicked", title: "Wicked", year: 2024, genre: "Musical · Fantasy", category: "family", categoryLabel: "Family", rating: 6.9, quality: "4K", img: "posters/wicked.jpg", duration: "2h 38m" },
  { id: "barbie", title: "Barbie", year: 2023, genre: "Comedy · Adventure", category: "family", categoryLabel: "Family", rating: 6.9, quality: "4K", img: "posters/barbie.jpg", duration: "1h 54m" },
];

/* Posters that stay dark in small rails and device mockups. The full catalogue
   still uses `posters`; these only avoid the bright-white/pink one-sheets in
   high-visibility tickers. */
export const darkPosters = posters.filter(
  (poster) => !["one-piece", "deadpool-and-wolverine", "barbie", "f1"].includes(poster.id),
);

export const stats = [
  { value: 0, suffix: "", label: "Ads, trackers & telemetry", decimals: 0 },
  { value: 2, suffix: "", label: "Native platforms — Windows & Linux", decimals: 0 },
  { value: 100, suffix: "%", label: "Open source (GPL-3.0)", decimals: 0 },
  { value: 100, suffix: "%", label: "Free forever — no account", decimals: 0 },
];

export const testimonials = [
  {
    quote:
      "I cancelled three subscriptions the week I found Cinelab. Everything my family watches lives in one gorgeous app now — and it costs me nothing.",
    name: "Sarah Mitchell",
    role: "Film lover, 62 · Chicago",
    initials: "SM",
    hue: "from-accent-500 to-accent-500",
  },
  {
    quote:
      "The Bangla and Hindi hubs are unreal. My parents finally have one app they can actually use, with subtitles that just work.",
    name: "Arif Rahman",
    role: "Viewer · Dhaka",
    initials: "AR",
    hue: "from-accent-500 to-accent-500",
  },
  {
    quote:
      "As an anime fan, the extension ecosystem is a superpower. New sources in two taps, zero ads interrupting the good parts.",
    name: "Kenji Watanabe",
    role: "Anime fan, 19 · Osaka",
    initials: "KW",
    hue: "from-accent-500 to-accent-500",
  },
  {
    quote:
      "Movie night used to mean juggling four apps and four bills. Now the kids ask for 'the red app' — Wicked on repeat.",
    name: "Priya Sharma",
    role: "Mom of three · Mumbai",
    initials: "PS",
    hue: "from-white/35 to-white/15",
  },
  {
    quote:
      "Open source, no account, no telemetry — I audited the code myself. This is how streaming software should respect its users.",
    name: "Jonas Weber",
    role: "Software engineer · Berlin",
    initials: "JW",
    hue: "from-neutral-600 to-neutral-800",
  },
  {
    quote:
      "It runs beautifully on my old laptop and my phone picks up right where I left off. It genuinely feels like a $20-a-month product.",
    name: "Lucía Fernández",
    role: "Student, 24 · Madrid",
    initials: "LF",
    hue: "from-accent-500 to-accent-500",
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
    a: "Today: Windows 10/11 PCs and Linux (AppImage) — both ready to download. The Android version for phones, tablets and Android TV is in development and will be available soon; we kindly ask for your cooperation and patience in the meantime. Fire TV sideloading and store listings will follow the Android release. The interface is designed to feel native on every screen, from a pocket-sized phone to a living-room display.",
  },
  {
    q: "Where does the content come from?",
    a: "Cinelab ships as a clean, empty cinema. On a fresh install the app adds the verified community extensions repository (raw.githubusercontent.com/recloudstream/extensions/master/repo.json) automatically; everything else stays one click away. Android: Settings → Extensions → Add repository, or the ⋮ menu → Add all community repositories. Desktop: Discover tab → Add repository, or Built-in catalogue → Add all. Cinelab doesn't host or endorse any source; the full public community index is github.com/recloudstream/cs-repos.",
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
