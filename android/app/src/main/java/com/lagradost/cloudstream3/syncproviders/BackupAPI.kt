package com.lagradost.cloudstream3.syncproviders

/** Work in progress */
abstract class BackupAPI : AuthAPI() {
    /** Name used when writing new backups. Restores also fall back to [LEGACY_FILENAME]. */
    open val filename : String = NEW_FILENAME

    companion object {
        // New remote name; always used for writes (uploads) of fresh backups.
        const val NEW_FILENAME = "cinelab-backup.json"
        // Name used by CloudStream-era releases; kept so existing cloud backups are still found.
        const val LEGACY_FILENAME = "cloudstream-backup.json"
    }

    /** Get the backup file as a JSON string from the remote storage. Return null if not found/empty */
    @Throws
    open suspend fun downloadFile(auth: AuthData?) : String? = throw NotImplementedError()

    /**
     * Restore a backup: reads the current name first, then falls back to the
     * legacy name so pre-rename cloud backups are still found. Always writes the
     * new name — [uploadFile] is unaffected.
     */
    @Throws
    open suspend fun restoreFile(auth: AuthData?): String? {
        return downloadFileNamed(auth, filename) ?: downloadFileNamed(auth, LEGACY_FILENAME)
    }

    /**
     * Read a backup stored under an arbitrary remote file name. The default
     * implementation delegates to [downloadFile] for the current [filename] and
     * reports "not found" for anything else; override this so the legacy
     * fallback in [restoreFile] can actually reach the old remote file.
     */
    @Throws
    open suspend fun downloadFileNamed(auth: AuthData?, name: String): String? {
        return if (name == filename) downloadFile(auth) else null
    }

    /** Get the backup file as a JSON string from the remote storage. */
    @Throws
    open suspend fun uploadFile(auth: AuthData?, data : String) : String? = throw NotImplementedError()
}