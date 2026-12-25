# Android Compose UX audit

This is a code-review inventory, not a claim of phone/LDPlayer verification. Working subtitle playback was not changed during this audit.

## Fixes in this branch

- **Home:** inaccurate pull-to-refresh copy now points to the refresh button; provider instance changes invalidate cached content on return or late initialization. Progressive lists get keys, including duplicate IDs.
- **Search:** failed/partial empty results offer retry and no longer claim every provider failed; results have duplicate-safe keys, filters can scroll horizontally, and the keyboard has inset handling.
- **Detail/navigation:** empty encoded route arguments now occupy a path segment; loading/failure disables play, detail loading runs on IO, cancellation propagates, and bookmark state refreshes on resume.
- **Library:** lifecycle refresh, IO reads, loading/error/retry, confirmation for clearing, and clear-result feedback replace stale and silent behavior. Imaginary collection controls were removed; a single vertical scrolling layout replaces the clipped nested grid.
- **Downloads:** removed nonfunctional management controls, exposed loading/error/retry, preserved unknown statuses, and clarified that management is not available.
- **Extensions:** switches use the plugin registry's actual loaded state and update Compose state; switch states now persist across restarts and reloads. Reload/update errors are surfaced. Header sizing and action targets were improved.
- **Explore/settings:** fake Explore filters and load-more were replaced by an unavailable message with a Search link. Settings that merely saved values but were not consumed by the Compose player are labelled unavailable. Adult-content setting notes the restart requirement.
- **Shell/shared controls:** keyboard resize/insets and larger common touch targets; search filters avoid horizontal clipping.

## Missing features / remaining engineering

- Real Explore discovery and pagination, including API integration, loading, failures and filters.
- Collections CRUD, membership and filtering are implemented; verify on devices. Transactional clear and recovery/reporting for partial deletion are still needed.
- Real download creation, pause/resume/cancel/delete, accurate live progress and error recovery; persistent updates when returning to Downloads.
- Verify persisted extension enabled state across app restarts and reloads; add reliable progress/error handling, duplicate-operation protection, and user confirmation for destructive repository/extension removal. Reload currently reloads/updates plugins, and disabled extensions should remain disabled. Verify Home invalidation after changes that mutate an existing provider in place.
- Wire quality defaults, skip intro, autoplay, subtitle appearance, reduced motion and tracking to actual behavior before exposing them as controls. Remember-position now controls progress saving and restoration.
- Detail episode watched state and robust loading/retry for provider/network failures; evaluate long titles and large text in the fixed-height hero.
- Improve accessibility semantics, focus order, contrast and all remaining small controls; validate responsive layout, long labels, landscape, font scaling and screen readers across every screen. Stable keys for all remaining lazy items and better duplicate handling in bookmark rows still need review.
- Review backdrop/overlay stacking, system and gesture insets, Back handling and IME behavior on physical devices. The legacy unused `screens/player/PlayerOverlay.kt` contains placeholder actions; current navigation uses `DesktopPlayerScreen` instead.
- Provider errors may still be suppressed by lower-level datastore/provider helpers; clear may partially succeed before a failure. Resume metadata migration and write ordering deserve further review.
- Subtitle completion still requires phone/LDPlayer checks of external selection, same-language tracks, labels, period-mismatch fallback and external IDs. Known accepted limitations: extensionless files skipped, some subtitle load failures silent, and structurally equal embedded Media3 track groups ambiguous. Migrate deprecated Media3 legacy decoding carefully without regressing headers or playback.

## Phone / LDPlayer checks

1. Install an APK from the final green CI run; check Home/Search progressive results, scrolling and shimmer smoothness with slow, failing and many extensions. Search with keyboard visible and retry a failure.
2. Navigate Home, Search, Detail, Library, Downloads, Extensions and Settings repeatedly; test Back, rotation, gesture navigation, status/navigation bars, large fonts and TalkBack. Check empty/error/retry and large bookmark collections.
3. Toggle/reload extensions, leave and return to Home; verify new/removed provider rows and persistence after restart. Verify bookmarks refresh after clearing and confirm downloads remain intact.
4. In player portrait/landscape, check controls, Back/overlay stacking and playback; repeat the subtitle scenarios above. Confirm no regression on the actual phone and LDPlayer.

CI unit/emulator results are separate from these device checks. Never merge this branch into main without reviewing the upstream removal of `desktop/` and `bridge/`.
