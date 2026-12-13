package com.cinelab.bridge

import org.objectweb.asm.ClassReader
import org.objectweb.asm.ClassWriter
import org.objectweb.asm.commons.ClassRemapper
import org.objectweb.asm.commons.Remapper
import java.io.File

/**
 * Reverses the name mangling that the (femtopedia fork of) dex2jar applies to
 * the extensions we load from dex.
 *
 * Kotlin compiles value-class intrinsics and hash-mangled members with a
 * dash, e.g. `kotlin.Result.constructor-impl(Object)Object` and
 * `foo-PZfE49U(...)`. When the extension is translated dex → JVM bytecode with
 * dex2jar, those dashes come out as underscores (`constructor_impl`,
 * `foo_PZfE49U`) — same rule for fields and class names. The published
 * kotlin-stdlib (and the CloudStream library) still carry the dashed names,
 * so every Kotlin value-class intrinsic that crosses the extension ↔ library
 * boundary links against a missing method at runtime, e.g.
 *
 *   NoSuchMethodError: java.lang.Object kotlin.Result.constructor_impl(java.lang.Object)
 *
 * (This is why extensions built with Kotlin 2.x crash inside `runCatching`
 * and anything else touching a value class — observed in loadLinks.)
 *
 * The translated classes are rewritten in place to restore the dashed names,
 * using the inverse of the dex2jar rule on method, field and type names.
 * Only two shapes are touched:
 *
 *   `*_impl`        → `*-impl`          (fixed intrinsics, incl. `$default` stubs)
 *   `*_<7 alnum>`   → `*-<hash>`        (Kotlin value-class mangling, incl. `$default` stubs)
 *
 * Names outside those shapes (plain Java methods, `snake_case` Kotlin,
 * `$inlined$…` lambdas) are left alone. Kotlin property access in the
 * stdlib is exactly why `-impl` matters, and the `$$inlined$…` tail of a
 * mangled default stub is preserved verbatim.
 */
object NameDesanitizer {

    private val INTRINSIC = Regex("_impl(\\$default|\\$\\$inlined.*)?$")
    private val HASH = Regex("_([0-9A-Za-z]{7})(\\$default|\\$\\$inlined.*)?$")

    /** Inverse of the dex2jar `-` → `_` rule for a member or class name. */
    fun desanitize(name: String): String =
        name.replace(HASH) { m -> "-${m.groupValues[1]}${m.groupValues[2]}" }
            .replace(INTRINSIC) { m -> "-impl${m.groupValues[1]}" }

    /** Rewrite a single .class file in place. Returns true when bytes changed. */
    fun rewriteClassFile(file: File): Boolean {
        val bytes = file.readBytes()
        val rewritten = rewrite(bytes)
        if (rewritten.contentEquals(bytes)) return false
        file.writeBytes(rewritten)
        return true
    }

    /** Rewrite a .class image; public for tests. */
    fun rewrite(bytes: ByteArray): ByteArray {
        val reader = ClassReader(bytes)
        val writer = ClassWriter(ClassWriter.COMPUTE_MAXS)
        val remapper = object : Remapper() {
            override fun map(typeName: String?): String? =
                typeName?.let { desanitizeInternal(it) }

            override fun mapMethodName(owner: String?, name: String?, descriptor: String?): String? =
                name?.let(::desanitize)

            override fun mapFieldName(owner: String?, name: String?, descriptor: String?): String? =
                name?.let(::desanitize)
        }
        reader.accept(ClassRemapper(writer, remapper), 0)
        return writer.toByteArray()
    }

    /** Desanitise an internal type name, keeping `/` separated segments. */
    private fun desanitizeInternal(typeName: String): String {
        if (typeName.indexOf('_') < 0) return typeName
        fun segment(s: String) = desanitize(s)
        return typeName.split('/').joinToString("/", transform = ::segment)
    }

    /** Rewrite every .class file under [dir] in place. */
    fun desanitizeTree(dir: File) {
        for (classFile in dir.walkTopDown().filter { it.isFile && it.extension == "class" }) {
            rewriteClassFile(classFile)
        }
    }
}
