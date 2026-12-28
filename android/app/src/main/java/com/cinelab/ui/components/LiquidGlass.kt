package com.cinelab.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.unit.dp

/** Layered glass tint: deliberately never samples the player's SurfaceView. */
internal fun Modifier.liquidGlass(shape: Shape, panel: Boolean = false): Modifier =
    shadow(if (panel) 8.dp else 3.dp, shape, clip = false)
        .clip(shape)
        .background(if (panel) Color(0xCC121216) else Color(0x88141418))
        .background(Brush.verticalGradient(listOf(Color(0x20FFFFFF), Color(0x03FFFFFF), Color.Transparent)))
        .border(0.7.dp, Brush.verticalGradient(listOf(Color(0x38FFFFFF), Color(0x14FFFFFF))), shape)
