# Cinelab Android — New Compose UI Architecture

## Overview

The Android app has been completely rebuilt from scratch using **Jetpack Compose** to match the desktop app's UX exactly. The new UI layer mirrors the Netflix-style design system and navigation flow of the Electron desktop app while leveraging the existing CloudStream3 backend infrastructure.

## Design System

### Color Palette (Matching Desktop CSS Variables)

```kotlin
// Netflix "Premiere" Dark Theme (Default)
--bg: #141414              → DarkBg
--bg-elev: #181818         → DarkBgElev
--surface: #1F1F1F         → DarkSurface
--surface-2: #2B2B2B       → DarkSurface2
--surface-3: #3A3A3A       → DarkSurface3
--border: #3A3A3A          → DarkBorder
--border-soft: #2B2B2B     → DarkBorderSoft
--text: #FFFFFF            → DarkText
--text-muted: #B3B3B3      → DarkTextMuted
--text-faint: #808080      → DarkTextFaint

// Cinema Red Accent
--accent: #E50914          → CinemaRed
--accent-hover: #F40612    → CinemaRedHover
--accent-soft: rgba(229, 9, 20, 0.16) → CinemaRedSoft
--accent-contrast: #FFFFFF → CinemaRedContrast

// Status Colors
--ok: #46C783              → StatusOk
--danger: #E5484D          → StatusDanger
--warn: #D9A03F            → StatusWarn
```

### Theme Modes

1. **Netflix** (Default) — True black canvas (#141414), cinema red accent
2. **AMOLED Black** — Pure black (#000000) for OLED displays
3. **Linen Light** — Light theme with white/gray surfaces
4. **Follow System** — Auto-switches based on system dark mode

### Typography

- **Font Family**: Inter (falls back to system sans-serif on Android)
- **Display**: ExtraBold, 40sp
- **Headline**: Bold, 24-28sp
- **Title**: SemiBold/Bold, 14-20sp
- **Body**: Normal, 11-15sp
- **Label**: Bold/ExtraBold, 9-13sp with letter-spacing

## Navigation Architecture

### Top-Level Destinations (Matching Desktop Command Bar)

The desktop app uses a top command bar with: **Home · Explore · Search · Library · Downloads · Extensions · Settings**

On Android, this is adapted as:
- **Top Bar**: Cinelab brand logo + Extensions/Explore/Settings icons
- **Bottom Navigation**: Home, Search, Library, Downloads (thumb-friendly)

### Navigation Routes

```kotlin
sealed class CinelabDestination {
    data object Home : CinelabDestination("home")
    data object Explore : CinelabDestination("explore")
    data object Search : CinelabDestination("search")
    data object Library : CinelabDestination("library")
    data object Downloads : CinelabDestination("downloads")
    data object Extensions : CinelabDestination("extensions")
    data object Settings : CinelabDestination("settings")
    data object Detail : CinelabDestination("detail/{providerName}/{providerUrl}")
}
```

## Screens

### 1. Home Screen (`HomeScreen.kt`)

**Desktop equivalent**: `#screen-home`

**Features**:
- **Hero Banner** — Auto-rotating featured titles (7s interval) with:
  - Backdrop image with gradient overlays
  - Title, meta (year, rating, type), plot
  - Play & More Info buttons
  - Carousel dots for manual navigation
- **Continue Watching** — Horizontal scroll of 16:9.5 landscape cards with progress bars
- **Type Filter** — Segmented control (All / Movies / Series / Anime / Live TV)
- **Provider Rows** — Horizontal poster walls from each extension
- **Empty State** — CTA to browse extensions when none loaded

**Key Components**:
- `HeroBanner` — Editorial featured banner
- `ContinueWatchingCard` — Landscape card with progress strip
- `HomeTypeFilter` — Segmented control
- `HomeRowSection` — Horizontal poster scroller

### 2. Search Screen (`SearchScreen.kt`)

**Desktop equivalent**: `#screen-search`

**Features**:
- **Search Box** — Pill-shaped input with icon, placeholder, clear button
- **Filter Chips** — Movies / Series / Anime + Year dropdown
- **Search History** — Recent searches with remove buttons
- **Results Grid** — Adaptive grid (128dp min) with skeleton loading
- **Load More** — Pagination button

**Key Components**:
- `SearchBox` — Pill-shaped input
- `FilterChip` — Toggle chip
- `HistoryChip` — Recent search with remove
- `PosterSkeleton` — Shimmer loading placeholder

### 3. Detail Screen (`DetailScreen.kt`)

**Desktop equivalent**: `#screen-detail`

**Features**:
- **Hero Section** — Full-width backdrop with:
  - Gradient overlays (horizontal + vertical)
  - Poster + info side-by-side
  - Type badge, title, meta row (year, duration, rating, score)
  - Plot (3-line clamp), tags (pill chips)
  - Play button + Library toggle
- **Cast Section** — Horizontal scroll of actor cards (62dp circular photos)
- **Episode Browser** — Season selector + episode grid (52dp square buttons with watched markers)
- **Recommendations** — Horizontal poster wall

**Key Components**:
- `DetailHero` — Backdrop + poster + info
- `ActorCard` — Circular photo + name/role
- `SeasonSelector` — Horizontal season pills
- `EpisodeButton` — Square button with watched dot

### 4. Library Screen (`LibraryScreen.kt`)

**Desktop equivalent**: `#screen-library`

**Features**:
- **Continue Watching** — Horizontal scroll
- **Collections** — Chip bar (All / Favorites / Watch Later / + New list)
- **Bookmarks Grid** — Adaptive poster grid
- **Clear All** — Button in header

**Key Components**:
- `CollectionChip` — Pill chip with selected state

### 5. Downloads Screen (`DownloadsScreen.kt`)

**Desktop equivalent**: `#screen-downloads`

**Features**:
- **Download Rows** — Card with icon, name, size, status pill, progress bar, actions
- **Status Pills** — QUEUED / DOWNLOADING / DONE / ERROR / CANCELLED / INTERRUPTED
- **Actions** — Cancel (downloading), Retry (error), Remove (done)
- **Clear Finished** — Header action

**Key Components**:
- `DownloadRow` — Horizontal card
- `StatusPill` — Colored badge

### 6. Extensions Screen (`ExtensionsScreen.kt`)

**Desktop equivalent**: `#screen-extensions`

**Features**:
- **Bridge Status Bar** — Online/offline indicator with colored dot
- **Tabs** — Installed / Discover / Repositories
- **Installed Tab** — Extension cards with toggles, update pills, remove
- **Discover Tab** — Repository URL input + built-in catalogue + filter
- **Repositories Tab** — Repository cards with remove

**Key Components**:
- `BridgeStatusBar` — Status indicator
- `ExtensionCard` — Card with icon, name, version, toggle
- `RepositoryCard` — Card with name, URL, description

### 7. Settings Screen (`SettingsScreen.kt`)

**Desktop equivalent**: `#screen-settings`

**Features**:
- **Card Grid** — Grouped settings in cards
- **Appearance** — Theme selector, accent color swatches, reduce motion
- **Playback** — Default quality, skip intro, autoplay, remember position
- **Subtitles** — Size (S/M/L/XL), color swatches
- **Explore & Tracking** — TMDB key, Trakt sign-in
- **Extensions** — Auto-update, jsDelivr proxy
- **About** — Version, check updates, repository link

**Key Components**:
- `SettingsCard` — Grouped card with title/subtitle
- `SettingsRow` — Label + hint + control

### 8. Explore Screen (`ExploreScreen.kt`)

**Desktop equivalent**: `#screen-explore`

**Features**:
- **Media Type Toggle** — Movies / Series
- **Section Selector** — Trending / Popular / Top rated / Now playing / Upcoming
- **Filters** — Genre / Year / Sort dropdowns
- **Results Grid** — Adaptive poster grid
- **Load More** — Pagination button
- **Empty State** — CTA to add TMDB key

### 9. Player Overlay (`PlayerOverlay.kt`)

**Desktop equivalent**: `.player-overlay`

**Features**:
- **Full-screen video** with gradient overlays (top + bottom)
- **Top Bar** — Back button, title, subtitle
- **Skip Intro Button** — Absolute positioned
- **Bottom Controls** — Seek bar, play/pause, time, speed, mute, download, library, fullscreen, PiP
- **Auto-hiding HUD** — Tap to toggle

**Key Components**:
- `PlayerOverlay` — Full-screen composable

## Shared Components (`Components.kt`)

### PosterCard
- 2:3 aspect ratio, 6dp corner radius
- Poster image or fallback initial letter
- Type label badge (top-left)
- Sources count badge (top-right)
- Title/subtitle overlay (bottom gradient)
- Progress strip (bottom 3px)

### PosterSkeleton
- Shimmer loading placeholder
- Animated gradient sweep

### SectionHeader
- Title + provider tag + action slot

### AccentButton / GhostButton
- Primary and secondary button styles

### SegmentedControl
- Pill-shaped button group

### FilterChip
- Toggle chip with selected state

### EmptyState
- Title + description + optional CTA

### CinelabSpinner
- Animated loading spinner

### CinelabToast
- Snackbar-style toast with border accent

## Architecture

### File Structure

```
android/app/src/main/java/com/cinelab/ui/
├── theme/
│   └── CinelabTheme.kt          # Design system (colors, typography, theme modes)
├── navigation/
│   ├── CinelabDestination.kt    # Navigation routes
│   └── CinelabNavShell.kt       # Main navigation shell (top bar + bottom nav + NavHost)
├── components/
│   └── Components.kt            # Shared UI components
├── screens/
│   ├── home/HomeScreen.kt       # Home with hero + provider rows
│   ├── search/SearchScreen.kt   # Unified search + filters
│   ├── detail/DetailScreen.kt   # Detail dossier layout
│   ├── library/LibraryScreen.kt # Bookmarks + continue watching
│   ├── downloads/DownloadsScreen.kt # Download queue
│   ├── extensions/ExtensionsScreen.kt # Extension management
│   ├── settings/SettingsScreen.kt # Settings card grid
│   ├── explore/ExploreScreen.kt # TMDB discovery
│   └── player/PlayerOverlay.kt  # Video player overlay
└── CinelabActivity.kt           # New Compose-based main activity
```

### Dependencies Added

```toml
# gradle/libs.versions.toml
navigation-compose = { module = "androidx.navigation:navigation-compose", version.ref = "navigationKtx" }
compose-material-icons-extended = { module = "org.jetbrains.compose.material:material-icons-extended", version.ref = "composeMultiplatform" }
```

### Integration

The new `CinelabActivity` is registered in `AndroidManifest.xml` as the launcher activity, replacing the Fragment-based `MainActivity`. The old `MainActivity` is preserved for backward compatibility.

```xml
<activity
    android:name="com.cinelab.ui.CinelabActivity"
    android:exported="true">
    <intent-filter>
        <action android:name="android.intent.action.MAIN" />
        <category android:name="android.intent.category.LAUNCHER" />
        <category android:name="android.intent.category.LEANBACK_LAUNCHER" />
    </intent-filter>
</activity>
```

## Backend Integration

The new UI layer is **backend-agnostic** — it displays placeholder data in the current implementation. To wire it to the existing CloudStream3 backend:

1. **Home Screen** → Connect to `HomeViewModel` and bridge API for provider rows
2. **Search Screen** → Connect to bridge search API with debounced queries
3. **Detail Screen** → Connect to `APIRepository` for title details, episodes, cast
4. **Library Screen** → Connect to local library store (bookmarks, continue watching)
5. **Downloads Screen** → Connect to `DownloadQueueService` and download state
6. **Extensions Screen** → Connect to `PluginManager` and `RepositoryManager`
7. **Settings Screen** → Connect to `PreferenceManager` and settings store
8. **Explore Screen** → Connect to TMDB API (via bridge or direct)
9. **Player Overlay** → Integrate with existing `PlayerActivity` and ExoPlayer

## Comparison: Desktop vs Android

| Feature | Desktop (Electron) | Android (Compose) |
|---------|-------------------|-------------------|
| Navigation | Top command bar | Top bar + Bottom nav |
| Hero Banner | Full-width, 264px height | Full-width, 264dp height |
| Poster Cards | 2:3 aspect, 128px grid | 2:3 aspect, 128dp adaptive |
| Detail Layout | Dossier (backdrop + poster + info) | Same dossier layout |
| Episode Grid | 52px square buttons | 52dp adaptive grid |
| Player | Full-screen overlay | Full-screen overlay |
| Theme | Netflix / AMOLED / Linen | Netflix / AMOLED / Linen |
| Accent | #E50914 cinema red | #E50914 cinema red |
| Typography | Inter font | Inter (system fallback) |

## Testing

To test the new UI:

```bash
cd android
./gradlew assembleStableDebug
adb install app/build/outputs/apk/stable/debug/app-stable-debug.apk
```

The new `CinelabActivity` will launch automatically.

## Future Enhancements

1. **Android TV Optimization** — D-pad navigation, focus management, leanback layouts
2. **Dynamic Colors** — Material You on Android 12+
3. **Predictive Back** — Gesture navigation with animated transitions
4. **Shared Element Transitions** — Hero animations between screens
5. **Offline Mode** — Cached home rows and library
6. **Widgets** — Home screen widgets for continue watching

## License

GPL-3.0-only. See [LICENSE](../../../LICENSE) and [NOTICE.md](../../../NOTICE.md).
