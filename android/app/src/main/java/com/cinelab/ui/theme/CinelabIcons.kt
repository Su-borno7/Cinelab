package com.cinelab.ui.theme

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathFillType
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.path
import androidx.compose.ui.unit.dp

/**
 * Custom vector icons replacing material-icons-extended (unavailable at
 * JetBrains Compose Multiplatform 1.12.0). Each icon is a 24×24dp vector
 * matching the Material Icons outlines.
 */
object CinelabIcons {
    val PreviousEpisode: ImageVector by lazy {
        ImageVector.Builder(name = "PreviousEpisode", defaultWidth = 24.dp, defaultHeight = 24.dp, viewportWidth = 24f, viewportHeight = 24f).apply {
            path(fill = SolidColor(Color.Black)) {
                moveTo(6f, 5f); lineTo(8f, 5f); lineTo(8f, 19f); lineTo(6f, 19f); close()
                moveTo(19f, 5f); lineTo(9f, 12f); lineTo(19f, 19f); close()
            }
        }.build()
    }
    val NextEpisode: ImageVector by lazy {
        ImageVector.Builder(name = "NextEpisode", defaultWidth = 24.dp, defaultHeight = 24.dp, viewportWidth = 24f, viewportHeight = 24f).apply {
            path(fill = SolidColor(Color.Black)) {
                moveTo(16f, 5f); lineTo(18f, 5f); lineTo(18f, 19f); lineTo(16f, 19f); close()
                moveTo(5f, 5f); lineTo(15f, 12f); lineTo(5f, 19f); close()
            }
        }.build()
    }


    val Home: ImageVector by lazy {
        ImageVector.Builder(name = "Home", defaultWidth = 24.dp, defaultHeight = 24.dp, viewportWidth = 24f, viewportHeight = 24f).apply {
            path(fill = SolidColor(Color.Black)) {
                moveTo(10f, 20f); lineTo(10f, 14f); lineTo(14f, 14f); lineTo(14f, 20f)
                lineTo(19f, 20f); lineTo(19f, 12f); lineTo(22f, 12f)
                lineTo(12f, 3f); lineTo(2f, 12f); lineTo(5f, 12f)
                lineTo(5f, 20f); close()
            }
        }.build()
    }

    val HomeOutlined: ImageVector by lazy {
        ImageVector.Builder(name = "HomeOutlined", defaultWidth = 24.dp, defaultHeight = 24.dp, viewportWidth = 24f, viewportHeight = 24f).apply {
            path(fill = SolidColor(Color.Black)) {
                moveTo(12f, 5.69f); lineTo(17f, 10.19f); lineTo(17f, 18f); lineTo(15f, 18f)
                lineTo(15f, 12f); lineTo(9f, 12f); lineTo(9f, 18f); lineTo(7f, 18f)
                lineTo(7f, 10.19f); close()
                moveTo(12f, 3f); lineTo(2f, 12f); lineTo(5f, 12f); lineTo(5f, 20f)
                lineTo(19f, 20f); lineTo(19f, 12f); lineTo(22f, 12f); close()
            }
        }.build()
    }

    val Search: ImageVector by lazy {
        ImageVector.Builder(name = "Search", defaultWidth = 24.dp, defaultHeight = 24.dp, viewportWidth = 24f, viewportHeight = 24f).apply {
            path(fill = SolidColor(Color.Black)) {
                moveTo(15.5f, 14f); lineTo(14.71f, 14f); lineTo(14.43f, 13.73f)
                curveTo(15.41f, 12.59f, 16f, 11.11f, 16f, 9.5f)
                curveTo(16f, 5.91f, 13.09f, 3f, 9.5f, 3f)
                curveTo(5.91f, 3f, 3f, 5.91f, 3f, 9.5f)
                curveTo(3f, 13.09f, 5.91f, 16f, 9.5f, 16f)
                curveTo(11.11f, 16f, 12.59f, 15.41f, 13.73f, 14.43f)
                lineTo(14f, 14.71f); lineTo(14f, 15.5f); lineTo(19f, 20.49f)
                lineTo(20.49f, 19f); close()
                moveTo(9.5f, 14f); curveTo(7.01f, 14f, 5f, 11.99f, 5f, 9.5f)
                curveTo(5f, 7.01f, 7.01f, 5f, 9.5f, 5f)
                curveTo(11.99f, 5f, 14f, 7.01f, 14f, 9.5f)
                curveTo(14f, 11.99f, 11.99f, 14f, 9.5f, 14f); close()
            }
        }.build()
    }

    val Bookmark: ImageVector by lazy {
        ImageVector.Builder(name = "Bookmark", defaultWidth = 24.dp, defaultHeight = 24.dp, viewportWidth = 24f, viewportHeight = 24f).apply {
            path(fill = SolidColor(Color.Black)) {
                moveTo(17f, 3f); horizontalLineTo(7f)
                curveTo(5.9f, 3f, 5f, 3.9f, 5f, 5f)
                lineTo(5f, 21f); lineTo(12f, 18f); lineTo(19f, 21f)
                lineTo(19f, 5f); curveTo(19f, 3.9f, 18.1f, 3f, 17f, 3f); close()
            }
        }.build()
    }

    val BookmarkBorder: ImageVector by lazy {
        ImageVector.Builder(name = "BookmarkBorder", defaultWidth = 24.dp, defaultHeight = 24.dp, viewportWidth = 24f, viewportHeight = 24f).apply {
            path(fill = SolidColor(Color.Black)) {
                moveTo(17f, 3f); horizontalLineTo(7f)
                curveTo(5.9f, 3f, 5f, 3.9f, 5f, 5f)
                lineTo(5f, 21f); lineTo(12f, 18f); lineTo(19f, 21f)
                lineTo(19f, 5f); curveTo(19f, 3.9f, 18.1f, 3f, 17f, 3f)
                moveTo(17f, 18f); lineTo(12f, 15.82f); lineTo(7f, 18f)
                lineTo(7f, 5f); lineTo(17f, 5f); close()
            }
        }.build()
    }

    val Download: ImageVector by lazy {
        ImageVector.Builder(name = "Download", defaultWidth = 24.dp, defaultHeight = 24.dp, viewportWidth = 24f, viewportHeight = 24f).apply {
            path(fill = SolidColor(Color.Black)) {
                moveTo(5f, 20f); horizontalLineTo(19f); verticalLineTo(18f); horizontalLineTo(5f); close()
                moveTo(19f, 9f); horizontalLineTo(15f); verticalLineTo(3f); horizontalLineTo(9f)
                verticalLineTo(9f); horizontalLineTo(5f); lineTo(12f, 16f); close()
            }
        }.build()
    }

    val DownloadOutlined: ImageVector by lazy {
        ImageVector.Builder(name = "DownloadOutlined", defaultWidth = 24.dp, defaultHeight = 24.dp, viewportWidth = 24f, viewportHeight = 24f).apply {
            path(fill = SolidColor(Color.Black)) {
                moveTo(13f, 5f); verticalLineTo(11f); horizontalLineTo(15.5f)
                lineTo(12f, 14.5f); lineTo(8.5f, 11f); horizontalLineTo(11f)
                verticalLineTo(5f); close()
                moveTo(19f, 9f); horizontalLineTo(17f); verticalLineTo(17f)
                horizontalLineTo(7f); verticalLineTo(9f); horizontalLineTo(5f)
                verticalLineTo(17f); curveTo(5f, 18.1f, 5.9f, 19f, 7f, 19f)
                horizontalLineTo(17f); curveTo(18.1f, 19f, 19f, 18.1f, 19f, 17f)
                close()
                moveTo(5f, 21f); horizontalLineTo(19f); verticalLineTo(19f); horizontalLineTo(5f); close()
            }
        }.build()
    }

    val Extension: ImageVector by lazy {
        ImageVector.Builder(name = "Extension", defaultWidth = 24.dp, defaultHeight = 24.dp, viewportWidth = 24f, viewportHeight = 24f).apply {
            path(fill = SolidColor(Color.Black)) {
                moveTo(20.5f, 11f); horizontalLineTo(19f); verticalLineTo(7f)
                curveTo(19f, 5.9f, 18.1f, 5f, 17f, 5f); horizontalLineTo(13f)
                verticalLineTo(3.5f); curveTo(13f, 2.12f, 11.88f, 1f, 10.5f, 1f)
                curveTo(9.12f, 1f, 8f, 2.12f, 8f, 3.5f); verticalLineTo(5f)
                horizontalLineTo(4f); curveTo(2.9f, 5f, 2f, 5.9f, 2f, 7f)
                verticalLineTo(10.8f); horizontalLineTo(3.5f)
                curveTo(4.9f, 10.8f, 6f, 11.9f, 6f, 13.3f)
                curveTo(6f, 14.7f, 4.9f, 15.8f, 3.5f, 15.8f)
                horizontalLineTo(2f); verticalLineTo(19.6f)
                curveTo(2f, 20.7f, 2.9f, 21.6f, 4f, 21.6f)
                horizontalLineTo(7.8f); verticalLineTo(20.1f)
                curveTo(7.8f, 18.7f, 8.9f, 17.6f, 10.3f, 17.6f)
                curveTo(11.7f, 17.6f, 12.8f, 18.7f, 12.8f, 20.1f)
                verticalLineTo(21.6f); horizontalLineTo(17f)
                curveTo(18.1f, 21.6f, 19f, 20.7f, 19f, 19.6f)
                verticalLineTo(16f); horizontalLineTo(20.5f)
                curveTo(21.88f, 16f, 23f, 14.88f, 23f, 13.5f)
                curveTo(23f, 12.12f, 21.88f, 11f, 20.5f, 11f); close()
            }
        }.build()
    }

    val ExtensionOutlined: ImageVector by lazy {
        ImageVector.Builder(name = "ExtensionOutlined", defaultWidth = 24.dp, defaultHeight = 24.dp, viewportWidth = 24f, viewportHeight = 24f).apply {
            path(fill = SolidColor(Color.Black)) {
                moveTo(20.5f, 11f); horizontalLineTo(19f); verticalLineTo(7f)
                curveTo(19f, 5.9f, 18.1f, 5f, 17f, 5f); horizontalLineTo(13f)
                verticalLineTo(3.5f); curveTo(13f, 2.12f, 11.88f, 1f, 10.5f, 1f)
                curveTo(9.12f, 1f, 8f, 2.12f, 8f, 3.5f); verticalLineTo(5f)
                horizontalLineTo(4f); curveTo(2.9f, 5f, 2f, 5.9f, 2f, 7f)
                verticalLineTo(10.8f); horizontalLineTo(3.5f)
                curveTo(4.9f, 10.8f, 6f, 11.9f, 6f, 13.3f)
                curveTo(6f, 14.7f, 4.9f, 15.8f, 3.5f, 15.8f)
                horizontalLineTo(2f); verticalLineTo(19.6f)
                curveTo(2f, 20.7f, 2.9f, 21.6f, 4f, 21.6f)
                horizontalLineTo(7.8f); verticalLineTo(20.1f)
                curveTo(7.8f, 18.7f, 8.9f, 17.6f, 10.3f, 17.6f)
                curveTo(11.7f, 17.6f, 12.8f, 18.7f, 12.8f, 20.1f)
                verticalLineTo(21.6f); horizontalLineTo(17f)
                curveTo(18.1f, 21.6f, 19f, 20.7f, 19f, 19.6f)
                verticalLineTo(16f); horizontalLineTo(20.5f)
                curveTo(21.88f, 16f, 23f, 14.88f, 23f, 13.5f)
                curveTo(23f, 12.12f, 21.88f, 11f, 20.5f, 11f)
                moveTo(20.5f, 14f); horizontalLineTo(17f); verticalLineTo(19.6f)
                horizontalLineTo(14.5f); curveTo(14f, 17.4f, 12.1f, 15.6f, 10.3f, 15.6f)
                curveTo(8.5f, 15.6f, 6.5f, 17.4f, 6f, 19.6f)
                horizontalLineTo(4f); verticalLineTo(17.5f)
                curveTo(6f, 16.8f, 7.5f, 14.9f, 7.5f, 13.3f)
                curveTo(7.5f, 11.7f, 6f, 9.8f, 4f, 9.1f)
                verticalLineTo(7f); horizontalLineTo(9.5f)
                verticalLineTo(3.5f); curveTo(9.5f, 2.95f, 9.95f, 2.5f, 10.5f, 2.5f)
                curveTo(11.05f, 2.5f, 11.5f, 2.95f, 11.5f, 3.5f)
                verticalLineTo(7f); horizontalLineTo(17f)
                verticalLineTo(12.5f); horizontalLineTo(20.5f)
                curveTo(21.05f, 12.5f, 21.5f, 12.95f, 21.5f, 13.5f)
                curveTo(21.5f, 14.05f, 21.05f, 14f, 20.5f, 14f); close()
            }
        }.build()
    }

    val Explore: ImageVector by lazy {
        ImageVector.Builder(name = "Explore", defaultWidth = 24.dp, defaultHeight = 24.dp, viewportWidth = 24f, viewportHeight = 24f).apply {
            path(fill = SolidColor(Color.Black)) {
                moveTo(12f, 10.9f); curveTo(11.39f, 10.9f, 10.9f, 11.39f, 10.9f, 12f)
                curveTo(10.9f, 12.61f, 11.39f, 13.1f, 12f, 13.1f)
                curveTo(12.61f, 13.1f, 13.1f, 12.61f, 13.1f, 12f)
                curveTo(13.1f, 11.39f, 12.61f, 10.9f, 12f, 10.9f)
                moveTo(12f, 2f); curveTo(6.48f, 2f, 2f, 6.48f, 2f, 12f)
                curveTo(2f, 17.52f, 6.48f, 22f, 12f, 22f)
                curveTo(17.52f, 22f, 22f, 17.52f, 22f, 12f)
                curveTo(22f, 6.48f, 17.52f, 2f, 12f, 2f)
                moveTo(14.19f, 14.19f); lineTo(6f, 18f); lineTo(9.81f, 9.81f)
                lineTo(18f, 6f); close()
            }
        }.build()
    }

    val ExploreOutlined: ImageVector by lazy {
        ImageVector.Builder(name = "ExploreOutlined", defaultWidth = 24.dp, defaultHeight = 24.dp, viewportWidth = 24f, viewportHeight = 24f).apply {
            path(fill = SolidColor(Color.Black)) {
                moveTo(12f, 2f); curveTo(6.48f, 2f, 2f, 6.48f, 2f, 12f)
                curveTo(2f, 17.52f, 6.48f, 22f, 12f, 22f)
                curveTo(17.52f, 22f, 22f, 17.52f, 22f, 12f)
                curveTo(22f, 6.48f, 17.52f, 2f, 12f, 2f)
                moveTo(12f, 20f); curveTo(7.59f, 20f, 4f, 16.41f, 4f, 12f)
                curveTo(4f, 7.59f, 7.59f, 4f, 12f, 4f)
                curveTo(16.41f, 4f, 20f, 7.59f, 20f, 12f)
                curveTo(20f, 16.41f, 16.41f, 20f, 12f, 20f)
                moveTo(14.19f, 14.19f); lineTo(6f, 18f); lineTo(9.81f, 9.81f)
                lineTo(18f, 6f); close()
                moveTo(12f, 10.9f); curveTo(11.39f, 10.9f, 10.9f, 11.39f, 10.9f, 12f)
                curveTo(10.9f, 12.61f, 11.39f, 13.1f, 12f, 13.1f)
                curveTo(12.61f, 13.1f, 13.1f, 12.61f, 13.1f, 12f)
                curveTo(13.1f, 11.39f, 12.61f, 10.9f, 12f, 10.9f); close()
            }
        }.build()
    }

    val Settings: ImageVector by lazy {
        ImageVector.Builder(name = "Settings", defaultWidth = 24.dp, defaultHeight = 24.dp, viewportWidth = 24f, viewportHeight = 24f).apply {
            path(fill = SolidColor(Color.Black)) {
                moveTo(19.14f, 12.94f)
                curveTo(19.19f, 12.63f, 19.22f, 12.32f, 19.22f, 12f)
                curveTo(19.22f, 11.68f, 19.19f, 11.37f, 19.14f, 11.06f)
                lineTo(21.16f, 9.48f); curveTo(21.34f, 9.34f, 21.39f, 9.08f, 21.28f, 8.87f)
                lineTo(19.36f, 5.55f); curveTo(19.24f, 5.34f, 18.99f, 5.26f, 18.77f, 5.34f)
                lineTo(16.4f, 6.29f); curveTo(15.9f, 5.91f, 15.36f, 5.59f, 14.77f, 5.35f)
                lineTo(14.42f, 2.83f); curveTo(14.38f, 2.6f, 14.18f, 2.43f, 13.95f, 2.43f)
                horizontalLineTo(10.12f); curveTo(9.89f, 2.43f, 9.69f, 2.6f, 9.65f, 2.83f)
                lineTo(9.3f, 5.35f); curveTo(8.71f, 5.59f, 8.17f, 5.91f, 7.67f, 6.29f)
                lineTo(5.3f, 5.34f); curveTo(5.08f, 5.26f, 4.83f, 5.34f, 4.71f, 5.55f)
                lineTo(2.79f, 8.87f); curveTo(2.68f, 9.08f, 2.73f, 9.34f, 2.91f, 9.48f)
                lineTo(4.93f, 11.06f); curveTo(4.88f, 11.37f, 4.85f, 11.68f, 4.85f, 12f)
                curveTo(4.85f, 12.32f, 4.88f, 12.63f, 4.93f, 12.94f)
                lineTo(2.91f, 14.52f); curveTo(2.73f, 14.66f, 2.68f, 14.92f, 2.79f, 15.13f)
                lineTo(4.71f, 18.45f); curveTo(4.83f, 18.66f, 5.08f, 18.74f, 5.3f, 18.66f)
                lineTo(7.67f, 17.71f); curveTo(8.17f, 18.09f, 8.71f, 18.41f, 9.3f, 18.65f)
                lineTo(9.65f, 21.17f); curveTo(9.69f, 21.4f, 9.89f, 21.57f, 10.12f, 21.57f)
                horizontalLineTo(13.95f); curveTo(14.18f, 21.57f, 14.38f, 21.4f, 14.42f, 21.17f)
                lineTo(14.77f, 18.65f); curveTo(15.36f, 18.41f, 15.9f, 18.09f, 16.4f, 17.71f)
                lineTo(18.77f, 18.66f); curveTo(18.99f, 18.74f, 19.24f, 18.66f, 19.36f, 18.45f)
                lineTo(21.28f, 15.13f); curveTo(21.39f, 14.92f, 21.34f, 14.66f, 21.16f, 14.52f)
                close()
                moveTo(12f, 15.6f); curveTo(10.02f, 15.6f, 8.4f, 13.98f, 8.4f, 12f)
                curveTo(8.4f, 10.02f, 10.02f, 8.4f, 12f, 8.4f)
                curveTo(13.98f, 8.4f, 15.6f, 10.02f, 15.6f, 12f)
                curveTo(15.6f, 13.98f, 13.98f, 15.6f, 12f, 15.6f); close()
            }
        }.build()
    }

    val SettingsOutlined: ImageVector by lazy {
        ImageVector.Builder(name = "SettingsOutlined", defaultWidth = 24.dp, defaultHeight = 24.dp, viewportWidth = 24f, viewportHeight = 24f).apply {
            path(fill = SolidColor(Color.Black)) {
                moveTo(19.14f, 12.94f)
                curveTo(19.19f, 12.63f, 19.22f, 12.32f, 19.22f, 12f)
                curveTo(19.22f, 11.68f, 19.19f, 11.37f, 19.14f, 11.06f)
                lineTo(21.16f, 9.48f); curveTo(21.34f, 9.34f, 21.39f, 9.08f, 21.28f, 8.87f)
                lineTo(19.36f, 5.55f); curveTo(19.24f, 5.34f, 18.99f, 5.26f, 18.77f, 5.34f)
                lineTo(16.4f, 6.29f); curveTo(15.9f, 5.91f, 15.36f, 5.59f, 14.77f, 5.35f)
                lineTo(14.42f, 2.83f); curveTo(14.38f, 2.6f, 14.18f, 2.43f, 13.95f, 2.43f)
                horizontalLineTo(10.12f); curveTo(9.89f, 2.43f, 9.69f, 2.6f, 9.65f, 2.83f)
                lineTo(9.3f, 5.35f); curveTo(8.71f, 5.59f, 8.17f, 5.91f, 7.67f, 6.29f)
                lineTo(5.3f, 5.34f); curveTo(5.08f, 5.26f, 4.83f, 5.34f, 4.71f, 5.55f)
                lineTo(2.79f, 8.87f); curveTo(2.68f, 9.08f, 2.73f, 9.34f, 2.91f, 9.48f)
                lineTo(4.93f, 11.06f); curveTo(4.88f, 11.37f, 4.85f, 11.68f, 4.85f, 12f)
                curveTo(4.85f, 12.32f, 4.88f, 12.63f, 4.93f, 12.94f)
                lineTo(2.91f, 14.52f); curveTo(2.73f, 14.66f, 2.68f, 14.92f, 2.79f, 15.13f)
                lineTo(4.71f, 18.45f); curveTo(4.83f, 18.66f, 5.08f, 18.74f, 5.3f, 18.66f)
                lineTo(7.67f, 17.71f); curveTo(8.17f, 18.09f, 8.71f, 18.41f, 9.3f, 18.65f)
                lineTo(9.65f, 21.17f); curveTo(9.69f, 21.4f, 9.89f, 21.57f, 10.12f, 21.57f)
                horizontalLineTo(13.95f); curveTo(14.18f, 21.57f, 14.38f, 21.4f, 14.42f, 21.17f)
                lineTo(14.77f, 18.65f); curveTo(15.36f, 18.41f, 15.9f, 18.09f, 16.4f, 17.71f)
                lineTo(18.77f, 18.66f); curveTo(18.99f, 18.74f, 19.24f, 18.66f, 19.36f, 18.45f)
                lineTo(21.28f, 15.13f); curveTo(21.39f, 14.92f, 21.34f, 14.66f, 21.16f, 14.52f)
                close()
                moveTo(12f, 15.6f); curveTo(10.02f, 15.6f, 8.4f, 13.98f, 8.4f, 12f)
                curveTo(8.4f, 10.02f, 10.02f, 8.4f, 12f, 8.4f)
                curveTo(13.98f, 8.4f, 15.6f, 10.02f, 15.6f, 12f)
                curveTo(15.6f, 13.98f, 13.98f, 15.6f, 12f, 15.6f); close()
            }
        }.build()
    }

    val ArrowBack: ImageVector by lazy {
        ImageVector.Builder(name = "ArrowBack", defaultWidth = 24.dp, defaultHeight = 24.dp, viewportWidth = 24f, viewportHeight = 24f).apply {
            path(fill = SolidColor(Color.Black)) {
                moveTo(20f, 11f); horizontalLineTo(7.83f); lineTo(13.42f, 5.41f)
                lineTo(12f, 4f); lineTo(4f, 12f); lineTo(12f, 20f)
                lineTo(13.41f, 18.59f); lineTo(7.83f, 13f)
                horizontalLineTo(20f); close()
            }
        }.build()
    }

    val PlayArrow: ImageVector by lazy {
        ImageVector.Builder(name = "PlayArrow", defaultWidth = 24.dp, defaultHeight = 24.dp, viewportWidth = 24f, viewportHeight = 24f).apply {
            path(fill = SolidColor(Color.Black)) {
                moveTo(8f, 5f); verticalLineTo(19f); lineTo(19f, 12f); close()
            }
        }.build()
    }

    val Pause: ImageVector by lazy {
        ImageVector.Builder(name = "Pause", defaultWidth = 24.dp, defaultHeight = 24.dp, viewportWidth = 24f, viewportHeight = 24f).apply {
            path(fill = SolidColor(Color.Black)) {
                moveTo(6f, 19f); horizontalLineTo(10f); verticalLineTo(5f); horizontalLineTo(6f); close()
                moveTo(14f, 5f); verticalLineTo(19f); horizontalLineTo(18f); verticalLineTo(5f); close()
            }
        }.build()
    }

    val Close: ImageVector by lazy {
        ImageVector.Builder(name = "Close", defaultWidth = 24.dp, defaultHeight = 24.dp, viewportWidth = 24f, viewportHeight = 24f).apply {
            path(fill = SolidColor(Color.Black)) {
                moveTo(19f, 6.41f); lineTo(17.59f, 5f); lineTo(12f, 10.59f)
                lineTo(6.41f, 5f); lineTo(5f, 6.41f); lineTo(10.59f, 12f)
                lineTo(5f, 17.59f); lineTo(6.41f, 19f); lineTo(12f, 13.41f)
                lineTo(17.59f, 19f); lineTo(19f, 17.59f); lineTo(13.41f, 12f)
                close()
            }
        }.build()
    }

    val Delete: ImageVector by lazy {
        ImageVector.Builder(name = "Delete", defaultWidth = 24.dp, defaultHeight = 24.dp, viewportWidth = 24f, viewportHeight = 24f).apply {
            path(fill = SolidColor(Color.Black)) {
                moveTo(6f, 19f); curveTo(6f, 20.1f, 6.9f, 21f, 8f, 21f)
                horizontalLineTo(16f); curveTo(17.1f, 21f, 18f, 20.1f, 18f, 19f)
                verticalLineTo(7f); horizontalLineTo(6f); close()
                moveTo(19f, 4f); horizontalLineTo(15.5f); lineTo(14.5f, 3f)
                horizontalLineTo(9.5f); lineTo(8.5f, 4f); horizontalLineTo(5f)
                verticalLineTo(6f); horizontalLineTo(19f); close()
            }
        }.build()
    }

    val Refresh: ImageVector by lazy {
        ImageVector.Builder(name = "Refresh", defaultWidth = 24.dp, defaultHeight = 24.dp, viewportWidth = 24f, viewportHeight = 24f).apply {
            path(fill = SolidColor(Color.Black)) {
                moveTo(17.65f, 6.35f)
                curveTo(16.2f, 4.9f, 14.21f, 4f, 12f, 4f)
                curveTo(7.58f, 4f, 4.01f, 7.58f, 4.01f, 12f)
                curveTo(4.01f, 16.42f, 7.58f, 20f, 12f, 20f)
                curveTo(15.73f, 20f, 18.84f, 17.45f, 19.73f, 14f)
                horizontalLineTo(17.65f); curveTo(16.83f, 16.33f, 14.61f, 18f, 12f, 18f)
                curveTo(8.69f, 18f, 6f, 15.31f, 6f, 12f)
                curveTo(6f, 8.69f, 8.69f, 6f, 12f, 6f)
                curveTo(13.66f, 6f, 15.14f, 6.69f, 16.22f, 7.78f)
                lineTo(13f, 11f); horizontalLineTo(20f); verticalLineTo(4f); close()
            }
        }.build()
    }

    val VolumeUp: ImageVector by lazy {
        ImageVector.Builder(name = "VolumeUp", defaultWidth = 24.dp, defaultHeight = 24.dp, viewportWidth = 24f, viewportHeight = 24f).apply {
            path(fill = SolidColor(Color.Black)) {
                moveTo(3f, 9f); verticalLineTo(15f); horizontalLineTo(7f)
                lineTo(12f, 20f); verticalLineTo(4f); lineTo(7f, 9f); close()
                moveTo(16.5f, 12f); curveTo(16.5f, 10.23f, 15.48f, 8.71f, 14f, 7.97f)
                verticalLineTo(16.02f); curveTo(15.48f, 15.29f, 16.5f, 13.77f, 16.5f, 12f)
                moveTo(14f, 3.23f); verticalLineTo(5.29f)
                curveTo(16.89f, 6.15f, 19f, 8.83f, 19f, 12f)
                curveTo(19f, 15.17f, 16.89f, 17.85f, 14f, 18.71f)
                verticalLineTo(20.77f); curveTo(18f, 19.86f, 21f, 16.28f, 21f, 12f)
                curveTo(21f, 7.72f, 18f, 4.14f, 14f, 3.23f); close()
            }
        }.build()
    }

    val VolumeOff: ImageVector by lazy {
        ImageVector.Builder(name = "VolumeOff", defaultWidth = 24.dp, defaultHeight = 24.dp, viewportWidth = 24f, viewportHeight = 24f).apply {
            path(fill = SolidColor(Color.Black)) {
                moveTo(16.5f, 12f); curveTo(16.5f, 10.23f, 15.48f, 8.71f, 14f, 7.97f)
                verticalLineTo(10.18f); lineTo(16.45f, 12.63f)
                curveTo(16.48f, 12.43f, 16.5f, 12.22f, 16.5f, 12f)
                moveTo(19f, 12f); curveTo(19f, 12.94f, 18.8f, 13.82f, 18.46f, 14.64f)
                lineTo(19.97f, 16.15f); curveTo(20.63f, 14.91f, 21f, 13.5f, 21f, 12f)
                curveTo(21f, 7.72f, 18f, 4.14f, 14f, 3.23f)
                verticalLineTo(5.29f); curveTo(16.89f, 6.15f, 19f, 8.83f, 19f, 12f)
                moveTo(4.27f, 3f); lineTo(3f, 4.27f); lineTo(7.73f, 9f)
                horizontalLineTo(3f); verticalLineTo(15f); horizontalLineTo(7f)
                lineTo(12f, 20f); verticalLineTo(13.27f); lineTo(16.25f, 17.52f)
                curveTo(15.58f, 18.04f, 14.83f, 18.45f, 14f, 18.71f)
                verticalLineTo(20.77f); curveTo(15.38f, 20.45f, 16.63f, 19.82f, 17.68f, 18.96f)
                lineTo(19.73f, 21f); lineTo(21f, 19.73f); close()
                moveTo(12f, 4f); lineTo(9.91f, 6.09f); lineTo(12f, 8.18f); close()
            }
        }.build()
    }

    val Fullscreen: ImageVector by lazy {
        ImageVector.Builder(name = "Fullscreen", defaultWidth = 24.dp, defaultHeight = 24.dp, viewportWidth = 24f, viewportHeight = 24f).apply {
            path(fill = SolidColor(Color.Black)) {
                moveTo(7f, 14f); horizontalLineTo(5f); verticalLineTo(5f)
                horizontalLineTo(14f); verticalLineTo(7f); horizontalLineTo(7f); close()
                moveTo(5f, 19f); horizontalLineTo(10f); verticalLineTo(17f)
                horizontalLineTo(7f); verticalLineTo(14f); horizontalLineTo(5f); close()
                moveTo(17f, 17f); verticalLineTo(14f); horizontalLineTo(19f)
                verticalLineTo(19f); horizontalLineTo(14f); verticalLineTo(17f); close()
                moveTo(14f, 5f); verticalLineTo(7f); horizontalLineTo(17f)
                verticalLineTo(10f); horizontalLineTo(19f); verticalLineTo(5f); close()
            }
        }.build()
    }

    val PiP: ImageVector by lazy {
        ImageVector.Builder(name = "PiP", defaultWidth = 24.dp, defaultHeight = 24.dp, viewportWidth = 24f, viewportHeight = 24f).apply {
            path(fill = SolidColor(Color.Black)) {
                moveTo(19f, 7f); horizontalLineTo(5f); curveTo(3.9f, 7f, 3f, 7.9f, 3f, 9f)
                verticalLineTo(15f); curveTo(3f, 16.1f, 3.9f, 17f, 5f, 17f)
                horizontalLineTo(19f); curveTo(20.1f, 17f, 21f, 16.1f, 21f, 15f)
                verticalLineTo(9f); curveTo(21f, 7.9f, 20.1f, 7f, 19f, 7f)
                moveTo(19f, 15f); horizontalLineTo(5f); verticalLineTo(9f)
                horizontalLineTo(19f); close()
                moveTo(13f, 10.5f); horizontalLineTo(18f); verticalLineTo(14f)
                horizontalLineTo(13f); close()
            }
        }.build()
    }

    val PlayCircle: ImageVector by lazy {
        ImageVector.Builder(name = "PlayCircle", defaultWidth = 24.dp, defaultHeight = 24.dp, viewportWidth = 24f, viewportHeight = 24f).apply {
            path(fill = SolidColor(Color.Black)) {
                moveTo(12f, 2f); curveTo(6.48f, 2f, 2f, 6.48f, 2f, 12f)
                curveTo(2f, 17.52f, 6.48f, 22f, 12f, 22f)
                curveTo(17.52f, 22f, 22f, 17.52f, 22f, 12f)
                curveTo(22f, 6.48f, 17.52f, 2f, 12f, 2f)
                moveTo(10f, 16.5f); verticalLineTo(7.5f)
                lineTo(16f, 12f); close()
            }
        }.build()
    }

    val OpenInNew: ImageVector by lazy {
        ImageVector.Builder(name = "OpenInNew", defaultWidth = 24.dp, defaultHeight = 24.dp, viewportWidth = 24f, viewportHeight = 24f).apply {
            path(fill = SolidColor(Color.Black)) {
                moveTo(19f, 19f); horizontalLineTo(5f); verticalLineTo(5f)
                horizontalLineTo(12f); verticalLineTo(3f); horizontalLineTo(5f)
                curveTo(3.89f, 3f, 3f, 3.9f, 3f, 5f)
                verticalLineTo(19f); curveTo(3f, 20.1f, 3.9f, 21f, 5f, 21f)
                horizontalLineTo(19f); curveTo(20.1f, 21f, 21f, 20.1f, 21f, 19f)
                verticalLineTo(12f); horizontalLineTo(19f); close()
                moveTo(14f, 3f); verticalLineTo(5f); horizontalLineTo(17.59f)
                lineTo(7.76f, 14.83f); lineTo(9.17f, 16.24f)
                lineTo(19f, 6.41f); verticalLineTo(10f); horizontalLineTo(21f)
                verticalLineTo(3f); close()
            }
        }.build()
    }

    val Error: ImageVector by lazy {
        ImageVector.Builder(name = "Error", defaultWidth = 24.dp, defaultHeight = 24.dp, viewportWidth = 24f, viewportHeight = 24f).apply {
            path(fill = SolidColor(Color.Black)) {
                moveTo(12f, 2f); curveTo(6.48f, 2f, 2f, 6.48f, 2f, 12f)
                curveTo(2f, 17.52f, 6.48f, 22f, 12f, 22f)
                curveTo(17.52f, 22f, 22f, 17.52f, 22f, 12f)
                curveTo(22f, 6.48f, 17.52f, 2f, 12f, 2f)
                moveTo(13f, 17f); horizontalLineTo(11f); verticalLineTo(15f)
                horizontalLineTo(13f); verticalLineTo(17f); close()
                moveTo(13f, 13f); horizontalLineTo(11f); verticalLineTo(7f)
                horizontalLineTo(13f); verticalLineTo(13f); close()
            }
        }.build()
    }

    val CheckCircle: ImageVector by lazy {
        ImageVector.Builder(name = "CheckCircle", defaultWidth = 24.dp, defaultHeight = 24.dp, viewportWidth = 24f, viewportHeight = 24f).apply {
            path(fill = SolidColor(Color.Black)) {
                moveTo(12f, 2f); curveTo(6.48f, 2f, 2f, 6.48f, 2f, 12f)
                curveTo(2f, 17.52f, 6.48f, 22f, 12f, 22f)
                curveTo(17.52f, 22f, 22f, 17.52f, 22f, 12f)
                curveTo(22f, 6.48f, 17.52f, 2f, 12f, 2f)
                moveTo(10f, 17f); lineTo(5f, 12f); lineTo(6.41f, 10.59f)
                lineTo(10f, 14.17f); lineTo(17.59f, 6.59f)
                lineTo(19f, 8f); close()
            }
        }.build()
    }

    val FullscreenExit: ImageVector by lazy {
        ImageVector.Builder(name = "FullscreenExit", defaultWidth = 24.dp, defaultHeight = 24.dp, viewportWidth = 24f, viewportHeight = 24f).apply {
            path(fill = SolidColor(Color.Black)) {
                moveTo(5f, 16f); horizontalLineTo(8f); verticalLineTo(19f)
                horizontalLineTo(10f); verticalLineTo(14f); horizontalLineTo(5f)
                close()
                moveTo(8f, 5f); horizontalLineTo(5f); verticalLineTo(10f)
                horizontalLineTo(10f); verticalLineTo(8f); horizontalLineTo(8f)
                close()
                moveTo(14f, 19f); horizontalLineTo(16f); verticalLineTo(16f)
                horizontalLineTo(19f); verticalLineTo(14f); horizontalLineTo(14f)
                close()
                moveTo(16f, 8f); horizontalLineTo(19f); verticalLineTo(10f)
                horizontalLineTo(14f); verticalLineTo(5f); horizontalLineTo(16f)
                close()
            }
        }.build()
    }

    val Warning: ImageVector by lazy {
        ImageVector.Builder(name = "Warning", defaultWidth = 24.dp, defaultHeight = 24.dp, viewportWidth = 24f, viewportHeight = 24f).apply {
            path(fill = SolidColor(Color.Black)) {
                moveTo(1f, 21f); horizontalLineTo(23f); lineTo(12f, 2f); close()
                moveTo(13f, 18f); horizontalLineTo(11f); verticalLineTo(16f)
                horizontalLineTo(13f); verticalLineTo(18f); close()
                moveTo(13f, 14f); horizontalLineTo(11f); verticalLineTo(10f)
                horizontalLineTo(13f); verticalLineTo(14f); close()
            }
        }.build()
    }
}
