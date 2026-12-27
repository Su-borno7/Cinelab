package com.cinelab.ui.components

import androidx.compose.animation.core.*
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.foundation.Canvas
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import com.cinelab.ui.theme.CinelabThemeDefaults
import com.cinelab.ui.theme.LocalCinelabColors

/**
 * Poster card matching the desktop's .poster-card — 2:3 aspect ratio,
 * rounded corners, hover/tap elevation with red border glow.
 */
@Composable
fun PosterCard(
    title: String,
    posterUrl: String?,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    subtitle: String? = null,
    typeLabel: String? = null,
    progressFraction: Float? = null,
    sourcesCount: Int? = null,
    width: Dp = 128.dp,
) {
    val colors = LocalCinelabColors.current
    val shape = RoundedCornerShape(6.dp)

    Box(
        modifier = modifier
            .width(width)
            .aspectRatio(2f / 3f)
            .clip(shape)
            .background(colors.surface2)
            .border(1.dp, colors.borderSoft, shape)
            .clickable(onClick = onClick),
    ) {
        if (posterUrl != null) {
            AsyncImage(
                model = posterUrl,
                contentDescription = title,
                contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize(),
            )
        } else {
            // Fallback — large initial letter
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(
                        Brush.linearGradient(
                            colors = listOf(colors.surface2, colors.surface3),
                            start = Offset(0f, 0f),
                            end = Offset(1f, 1f),
                        )
                    ),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    text = title.firstOrNull()?.uppercase() ?: "?",
                    fontSize = 40.sp,
                    fontWeight = FontWeight.Bold,
                    color = colors.textFaint,
                )
            }
        }

        // Type label (MOVIE / SERIES / ANIME)
        if (typeLabel != null) {
            Box(
                modifier = Modifier
                    .align(Alignment.TopStart)
                    .padding(6.dp)
                    .background(colors.accent, RoundedCornerShape(3.dp))
                    .padding(horizontal = 6.dp, vertical = 2.dp),
            ) {
                Text(
                    text = typeLabel.uppercase(),
                    fontSize = 8.sp,
                    fontWeight = FontWeight.ExtraBold,
                    color = colors.accentContrast,
                    letterSpacing = 1.2.sp,
                )
            }
        }

        // Sources count badge (top-right)
        if (sourcesCount != null && sourcesCount > 1) {
            Box(
                modifier = Modifier
                    .align(Alignment.TopEnd)
                    .padding(6.dp)
                    .background(Color(0xE60A0806), RoundedCornerShape(99.dp))
                    .border(1.dp, Color(0x2EFFFFFF), RoundedCornerShape(99.dp))
                    .padding(horizontal = 7.dp, vertical = 3.dp),
            ) {
                Text(
                    text = "$sourcesCount sources",
                    fontSize = 8.sp,
                    fontWeight = FontWeight.ExtraBold,
                    color = Color(0xFFF5F0E6),
                    letterSpacing = 0.6.sp,
                )
            }
        }

        // Title/meta overlay at bottom with space for progress bar
        Box(
            modifier = Modifier
                .align(Alignment.BottomStart)
                .fillMaxWidth()
                .background(
                    Brush.verticalGradient(
                        colors = listOf(Color.Transparent, Color(0xEB080604)),
                    )
                )
                .padding(start = 8.dp, end = 8.dp, top = 8.dp, bottom = if (progressFraction != null && progressFraction > 0f) 11.dp else 8.dp),
        ) {
            Column {
                Text(
                    text = title,
                    fontSize = 11.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = Color.White,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                    lineHeight = 14.sp,
                )
                if (subtitle != null) {
                    Text(
                        text = subtitle,
                        fontSize = 9.sp,
                        color = Color(0xFFB0B0B0),
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        letterSpacing = 0.4.sp,
                    )
                }
            }
        }

        // Progress strip at bottom (below title, not overlapping)
        if (progressFraction != null && progressFraction > 0f) {
            Box(
                modifier = Modifier
                    .align(Alignment.BottomStart)
                    .fillMaxWidth()
                    .height(3.dp)
                    .background(Color(0x29FFFFFF)),
            ) {
                Box(
                    modifier = Modifier
                        .fillMaxHeight()
                        .fillMaxWidth(progressFraction.coerceIn(0f, 1f))
                        .background(colors.accent),
                )
            }
        }
    }
}

/** One phase per loading region, shared by all its placeholders. */
@Composable
fun rememberShimmerPhase(): State<Float> = rememberInfiniteTransition(label = "shimmer").animateFloat(
    initialValue = 0f,
    targetValue = 1f,
    animationSpec = infiniteRepeatable(animation = tween(1350, easing = LinearEasing)),
    label = "shimmer-phase",
)

/** The brush is cached; only the draw translation reads the animated phase. */
fun Modifier.shimmerPlaceholder(phase: State<Float>, base: Color, highlight: Color): Modifier =
    drawWithCache {
        val brush = Brush.linearGradient(
            colors = listOf(base, highlight, base),
            start = Offset.Zero,
            end = Offset(size.width, size.height),
        )
        onDrawBehind {
            drawRect(base)
            translate(left = (phase.value * 2f - 1f) * size.width) {
                drawRect(brush)
            }
        }
    }

@Composable
fun PosterSkeleton(shimmerPhase: State<Float>, modifier: Modifier = Modifier) {
    val colors = LocalCinelabColors.current
    Box(
        modifier = modifier
            .width(128.dp)
            .aspectRatio(2f / 3f)
            .clip(RoundedCornerShape(6.dp))
            .shimmerPlaceholder(shimmerPhase, colors.surface2, colors.surface3),
    )
}

/**
 * Section row header matching desktop's .section-row-head
 */
@Composable
fun SectionHeader(
    title: String,
    modifier: Modifier = Modifier,
    providerTag: String? = null,
    action: @Composable (() -> Unit)? = null,
) {
    val colors = LocalCinelabColors.current

    Row(
        modifier = modifier
            .fillMaxWidth()
            .padding(bottom = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = title,
            fontSize = 16.sp,
            fontWeight = FontWeight.ExtraBold,
            color = colors.text,
        )
        if (providerTag != null) {
            Spacer(Modifier.width(10.dp))
            Box(
                modifier = Modifier
                    .border(1.dp, colors.border, RoundedCornerShape(99.dp))
                    .padding(horizontal = 8.dp, vertical = 3.dp),
            ) {
                Text(
                    text = providerTag.uppercase(),
                    fontSize = 8.sp,
                    fontWeight = FontWeight.Bold,
                    color = colors.textFaint,
                    letterSpacing = 1.4.sp,
                )
            }
        }
        Spacer(Modifier.weight(1f))
        action?.invoke()
    }
}

/**
 * Horizontal scrollable poster row matching the desktop's .posters grid.
 */
@Composable
fun PosterRow(
    items: List<PosterItem>,
    onItemClick: (PosterItem) -> Unit,
    modifier: Modifier = Modifier,
) {
    Row(
        modifier = modifier,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        items.forEach { item ->
            PosterCard(
                title = item.title,
                posterUrl = item.posterUrl,
                onClick = { onItemClick(item) },
                typeLabel = item.typeLabel,
                progressFraction = item.progressFraction,
                sourcesCount = item.sourcesCount,
                subtitle = item.subtitle,
            )
        }
    }
}

data class PosterItem(
    val id: String,
    val title: String,
    val posterUrl: String?,
    val typeLabel: String? = null,
    val subtitle: String? = null,
    val progressFraction: Float? = null,
    val sourcesCount: Int? = null,
    val providerName: String? = null,
    val providerUrl: String? = null,
    val year: String? = null,
    val resumeIsEpisode: Boolean = false,
    val resumeParentUrl: String? = null,
    val canResumeDirectly: Boolean = true,
)

/**
 * Accent button matching desktop's .btn-accent
 */
@Composable
fun AccentButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
) {
    val colors = LocalCinelabColors.current

    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    Box(
        modifier = modifier
            .defaultMinSize(minHeight = 48.dp)
            .clip(RoundedCornerShape(50))
            .background(if (!enabled) colors.surface3 else if (pressed) colors.accent.copy(alpha = 0.72f) else colors.accent)
            .clickable(interactionSource = interaction, indication = null, enabled = enabled, onClick = onClick)
            .padding(horizontal = 17.dp, vertical = 10.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = text,
            fontSize = 12.sp,
            fontWeight = FontWeight.Bold,
            color = if (enabled) Color.White else colors.textFaint,
            letterSpacing = 0.3.sp,
        )
    }
}

/**
 * Ghost/outline button matching desktop's .btn-ghost
 */
@Composable
fun GhostButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    small: Boolean = false,
    enabled: Boolean = true,
    destructive: Boolean = false,
    onDark: Boolean = false,
) {
    val colors = LocalCinelabColors.current
    val shape = RoundedCornerShape(50)
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()

    Box(
        modifier = modifier
            .defaultMinSize(minHeight = 48.dp)
            .clip(shape)
            .background(if (pressed) colors.accent.copy(alpha = 0.35f) else if (onDark) Color(0xC51B1517) else colors.surface2)
            .border(1.dp, if (destructive) colors.accent.copy(alpha = 0.7f) else colors.accent.copy(alpha = 0.35f), shape)
            .clickable(interactionSource = interaction, indication = null, enabled = enabled, onClick = onClick)
            .padding(
                horizontal = if (small) 12.dp else 17.dp,
                vertical = if (small) 6.dp else 10.dp,
            ),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = text,
            fontSize = if (small) 11.sp else 12.sp,
            fontWeight = FontWeight.Bold,
            color = if (!enabled) colors.textFaint else if (destructive) colors.accent else if (onDark) Color.White else colors.text,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            letterSpacing = 0.3.sp,
        )
    }
}

/**
 * Segmented control matching desktop's .segmented
 */
@Composable
fun SegmentedControl(
    options: List<String>,
    selectedIndex: Int,
    onSelected: (Int) -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = LocalCinelabColors.current

    Row(
        modifier = modifier
            .clip(RoundedCornerShape(CinelabThemeDefaults.pillRadius))
            .background(colors.surface2)
            .border(1.dp, colors.borderSoft, RoundedCornerShape(CinelabThemeDefaults.pillRadius))
            .padding(3.dp),
    ) {
        options.forEachIndexed { index, option ->
            val isSelected = index == selectedIndex
            Box(
                modifier = Modifier
                    .clip(RoundedCornerShape(CinelabThemeDefaults.pillRadius))
                    .then(
                        if (isSelected) Modifier.background(colors.accent)
                        else Modifier
                    )
                    .clickable { onSelected(index) }
                    .padding(horizontal = 14.dp, vertical = 6.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    text = option,
                    fontSize = 11.sp,
                    fontWeight = FontWeight.Bold,
                    color = if (isSelected) colors.accentContrast else colors.textMuted,
                )
            }
        }
    }
}

/**
 * Chip/tag matching desktop's .chip and .filter-chip
 */
@Composable
fun FilterChip(
    label: String,
    selected: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = LocalCinelabColors.current
    val shape = RoundedCornerShape(CinelabThemeDefaults.pillRadius)

    Box(
        modifier = modifier
            .defaultMinSize(minHeight = 48.dp)
            .clip(shape)
            .then(
                if (selected) Modifier
                    .background(colors.accent, shape)
                    .border(1.dp, colors.accent, shape)
                else Modifier
                    .background(colors.surface, shape)
                    .border(1.dp, colors.border, shape)
            )
            .clickable(onClick = onClick)
            .padding(horizontal = 13.dp, vertical = 6.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = label,
            fontSize = 11.sp,
            fontWeight = FontWeight.Bold,
            color = if (selected) Color.White else colors.textMuted,
        )
    }
}

/**
 * Empty state matching desktop's .empty-state
 */
@Composable
fun EmptyState(
    title: String,
    description: String,
    modifier: Modifier = Modifier,
    ctaText: String? = null,
    onCta: (() -> Unit)? = null,
) {
    val colors = LocalCinelabColors.current

    Column(
        modifier = modifier
            .fillMaxWidth()
            .padding(vertical = 60.dp, horizontal = 20.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text(
            text = title,
            fontSize = 19.sp,
            fontWeight = FontWeight.Bold,
            color = colors.text,
        )
        Spacer(Modifier.height(8.dp))
        Text(
            text = description,
            fontSize = 12.sp,
            color = colors.textMuted,
        )
        if (ctaText != null && onCta != null) {
            Spacer(Modifier.height(16.dp))
            AccentButton(text = ctaText, onClick = onCta)
        }
    }
}

/**
 * Spinner matching desktop's .spinner
 */
@Composable
fun CinelabSpinner(modifier: Modifier = Modifier, size: Dp = 20.dp) {
    val colors = LocalCinelabColors.current
    val transition = rememberInfiniteTransition(label = "spin")
    val angle = transition.animateFloat(
        initialValue = 0f,
        targetValue = 360f,
        animationSpec = infiniteRepeatable(
            animation = tween(700, easing = LinearEasing),
        ),
        label = "spin",
    )

    Box(
        modifier = modifier
            .size(size)
            .clip(RoundedCornerShape(99.dp))
            .background(Color.Transparent),
    ) {
        Canvas(modifier = Modifier.fillMaxSize()) {
            drawArc(
                color = colors.surface3,
                startAngle = 0f,
                sweepAngle = 360f,
                useCenter = false,
                style = androidx.compose.ui.graphics.drawscope.Stroke(width = 2.dp.toPx()),
            )
            drawArc(
                color = colors.accent,
                startAngle = angle.value,
                sweepAngle = 90f,
                useCenter = false,
                style = androidx.compose.ui.graphics.drawscope.Stroke(width = 2.dp.toPx()),
            )
        }
    }
}

/**
 * Toast matching desktop's .toast style — shown as a Snackbar.
 */
@Composable
fun CinelabToast(
    message: String,
    type: ToastType = ToastType.INFO,
    onDismiss: () -> Unit,
) {
    val colors = LocalCinelabColors.current
    val borderColor = when (type) {
        ToastType.INFO -> colors.accent
        ToastType.SUCCESS -> colors.ok
        ToastType.ERROR -> colors.danger
    }

    Surface(
        shape = RoundedCornerShape(CinelabThemeDefaults.cornerRadiusSm),
        color = colors.surface2,
        border = androidx.compose.foundation.BorderStroke(1.dp, colors.border),
        modifier = Modifier.padding(16.dp),
    ) {
        Row(
            modifier = Modifier.padding(12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(
                modifier = Modifier
                    .width(3.dp)
                    .height(24.dp)
                    .background(borderColor, RoundedCornerShape(2.dp)),
            )
            Spacer(Modifier.width(10.dp))
            Text(
                text = message,
                fontSize = 11.5.sp,
                color = colors.text,
                modifier = Modifier.weight(1f),
            )
        }
    }
}

enum class ToastType { INFO, SUCCESS, ERROR }
