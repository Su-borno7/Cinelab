package com.cinelab.bridge

import org.objectweb.asm.AnnotationVisitor
import org.objectweb.asm.ClassReader
import org.objectweb.asm.ClassVisitor
import org.objectweb.asm.ClassWriter
import org.objectweb.asm.Handle
import org.objectweb.asm.MethodVisitor
import org.objectweb.asm.Opcodes
import org.objectweb.asm.Type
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
 * using the inverse of the dex2jar rule on method, field, type and descriptor
 * names. Only two shapes are touched:
 *
 *   `*_impl`        → `*-impl`       (fixed intrinsics, incl. `$default` stubs and `$$inlined$…` tails)
 *   `*_<7 b64>`     → `*-<hash>`     (Kotlin value-class mangling, same tails — only when the 7
 *                                    characters mix upper case with lower case/digits, e.g. PZfE49U;
 *                                    plain words like `default_headers` are left alone)
 *
 * Everything else (plain Java methods, snake_case Kotlin, `$inlined$…` lambdas, ALL_CAPS constants)
 * is left alone. Renames are applied uniformly to declarations and references,
 * so the jar stays self-consistent; references back into the real stdlib now
 * resolve because the dashed names match what Kotlin emits.
 *
 * Implemented with raw ASM (core only) on purpose — no reliance on asm-commons
 * version behaviour.
 */
object NameDesanitizer {

    private val INTRINSIC = Regex("""_impl(\${'$'}default|\${'$'}\${'$'}inlined.*)?${'$'}""")
    private val HASH = Regex("""_([0-9A-Za-z]{7})(\${'$'}default|\${'$'}\${'$'}inlined.*)?${'$'}""")
    private val TYPE_TOKEN = Regex("[A-Za-z0-9_/$][A-Za-z0-9_/$.]*")
    private val OBJECT_TYPE = Regex("L([^;]+);")

    /** Inverse of the dex2jar `-` → `_` rule for a member or simple name. */
    fun desanitize(name: String): String =
        name.replace(HASH) { m ->
            // A Kotlin mangling hash is 7 base64 characters and (almost) always mixes upper and
            // lower case or digits (PZfE49U). Plain words (`default_headers`, `extract_quality`)
            // and constants (`MODE_PRIVATE`) also end in `_` + 7 letters; renaming those would
            // break references into the JDK, the Android shim or the CloudStream library.
            val hash = m.groupValues[1]
            if (looksLikeMangleHash(hash)) "-$hash${m.groupValues[2]}" else m.value
        }.replace(INTRINSIC) { m -> "-impl${m.groupValues[1]}" }

    private fun looksLikeMangleHash(hash: String): Boolean =
        hash.any { it.isUpperCase() } && hash.any { it.isLowerCase() || it.isDigit() }

    /** Desanitise an internal type name, keeping `/` separated segments. */
    fun desanitizeInternal(name: String): String =
        if (name.indexOf('_') < 0) name
        else name.split('/').joinToString("/") { desanitize(it) }

    /** Desanitise every object type appearing in a (method) descriptor. */
    fun desanitizeDesc(desc: String): String =
        if (desc.indexOf('_') < 0) desc
        else OBJECT_TYPE.replace(desc) { "L" + desanitizeInternal(it.groupValues[1]) + ";" }

    /** Desanitise an internal type appearing in a generic signature string. */
    fun desanitizeSignature(signature: String): String =
        if (signature.indexOf('_') < 0) signature
        else TYPE_TOKEN.replace(signature) { desanitizeInternal(it.value) }

    private fun desanitizeType(t: Type): Type = when (t.sort) {
        Type.OBJECT -> Type.getObjectType(desanitizeInternal(t.internalName))
        Type.ARRAY -> Type.getType(desanitizeDesc(t.descriptor))
        Type.METHOD -> Type.getMethodType(desanitizeDesc(t.descriptor))
        else -> t
    }

    private fun desanitizeHandle(h: Handle): Handle =
        Handle(h.tag, desanitizeInternal(h.owner), desanitize(h.name), desanitizeDesc(h.desc), h.isInterface)

    @Suppress("UNCHECKED_CAST")
    private fun remapFrame(frame: Array<out Any>?): Array<out Any>? =
        frame?.map { if (it is String) desanitizeInternal(it) else it }?.toTypedArray()

    private fun desanitizeAnnotationVisitor(av: AnnotationVisitor?): AnnotationVisitor? {
        if (av == null) return null
        return object : AnnotationVisitor(Opcodes.ASM9, av) {
            override fun visit(name: String?, value: Any?) {
                super.visit(name, when (value) {
                    is Type -> desanitizeType(value)
                    else -> value
                })
            }

            override fun visitEnum(name: String?, descriptor: String?, value: String?) {
                super.visitEnum(name, descriptor?.let(::desanitizeDesc), value)
            }

            override fun visitAnnotation(name: String?, descriptor: String?): AnnotationVisitor? =
                desanitizeAnnotationVisitor(super.visitAnnotation(name, descriptor?.let(::desanitizeDesc)))

            override fun visitArray(name: String?): AnnotationVisitor? =
                desanitizeAnnotationVisitor(super.visitArray(name))
        }
    }

    private class DesanitizeMethodVisitor(mv: MethodVisitor?) : MethodVisitor(Opcodes.ASM9, mv) {
        override fun visitMethodInsn(opcode: Int, owner: String?, name: String?, descriptor: String?, isInterface: Boolean) {
            super.visitMethodInsn(opcode, owner?.let(::desanitizeInternal), name?.let(::desanitize), descriptor?.let(::desanitizeDesc), isInterface)
        }

        override fun visitFieldInsn(opcode: Int, owner: String?, name: String?, descriptor: String?) {
            super.visitFieldInsn(opcode, owner?.let(::desanitizeInternal), name?.let(::desanitize), descriptor?.let(::desanitizeDesc))
        }

        override fun visitTypeInsn(opcode: Int, type: String?) {
            super.visitTypeInsn(opcode, type?.let(::desanitizeInternal))
        }

        override fun visitMultiANewArrayInsn(descriptor: String?, numDimensions: Int) {
            super.visitMultiANewArrayInsn(descriptor?.let(::desanitizeDesc), numDimensions)
        }

        override fun visitInvokeDynamicInsn(name: String?, descriptor: String?, bootstrapMethodHandle: Handle?, vararg bootstrapMethodArgs: Any?) {
            val args = bootstrapMethodArgs.map { arg ->
                when (arg) {
                    is Type -> desanitizeType(arg)
                    is Handle -> desanitizeHandle(arg)
                    else -> arg
                }
            }.toTypedArray()
            super.visitInvokeDynamicInsn(name?.let(::desanitize), descriptor?.let(::desanitizeDesc), bootstrapMethodHandle?.let(::desanitizeHandle), *args)
        }

        override fun visitLdcInsn(value: Any?) {
            when (value) {
                is Type -> super.visitLdcInsn(desanitizeType(value))
                is Handle -> super.visitLdcInsn(desanitizeHandle(value))
                else -> super.visitLdcInsn(value)
            }
        }

        override fun visitTryCatchBlock(start: org.objectweb.asm.Label?, end: org.objectweb.asm.Label?, handler: org.objectweb.asm.Label?, type: String?) {
            super.visitTryCatchBlock(start, end, handler, type?.let(::desanitizeInternal))
        }

        override fun visitFrame(type: Int, numLocal: Int, local: Array<out Any>?, numStack: Int, stack: Array<out Any>?) {
            super.visitFrame(type, numLocal, remapFrame(local), numStack, remapFrame(stack))
        }

        override fun visitLocalVariable(name: String?, descriptor: String?, signature: String?, start: org.objectweb.asm.Label?, end: org.objectweb.asm.Label?, index: Int) {
            super.visitLocalVariable(name, descriptor?.let(::desanitizeDesc), signature?.let(::desanitizeSignature), start, end, index)
        }

        override fun visitInsnAnnotation(typeRef: Int, typePath: org.objectweb.asm.TypePath?, descriptor: String?, visible: Boolean): AnnotationVisitor? =
            desanitizeAnnotationVisitor(super.visitInsnAnnotation(typeRef, typePath, descriptor?.let(::desanitizeDesc), visible))

        override fun visitTryCatchAnnotation(typeRef: Int, typePath: org.objectweb.asm.TypePath?, descriptor: String?, visible: Boolean): AnnotationVisitor? =
            desanitizeAnnotationVisitor(super.visitTryCatchAnnotation(typeRef, typePath, descriptor?.let(::desanitizeDesc), visible))

        override fun visitLocalVariableAnnotation(typeRef: Int, typePath: org.objectweb.asm.TypePath?, start: Array<out org.objectweb.asm.Label>?, end: Array<out org.objectweb.asm.Label>?, index: IntArray?, descriptor: String?, visible: Boolean): AnnotationVisitor? =
            desanitizeAnnotationVisitor(super.visitLocalVariableAnnotation(typeRef, typePath, start, end, index, descriptor?.let(::desanitizeDesc), visible))

        override fun visitAnnotation(descriptor: String?, visible: Boolean): AnnotationVisitor? =
            desanitizeAnnotationVisitor(super.visitAnnotation(descriptor?.let(::desanitizeDesc), visible))

        override fun visitParameterAnnotation(parameter: Int, descriptor: String?, visible: Boolean): AnnotationVisitor? =
            desanitizeAnnotationVisitor(super.visitParameterAnnotation(parameter, descriptor?.let(::desanitizeDesc), visible))

        override fun visitTypeAnnotation(typeRef: Int, typePath: org.objectweb.asm.TypePath?, descriptor: String?, visible: Boolean): AnnotationVisitor? =
            desanitizeAnnotationVisitor(super.visitTypeAnnotation(typeRef, typePath, descriptor?.let(::desanitizeDesc), visible))
    }

    private class DesanitizeClassVisitor(cv: ClassVisitor?) : ClassVisitor(Opcodes.ASM9, cv) {

        override fun visit(version: Int, access: Int, name: String?, signature: String?, superName: String?, interfaces: Array<String>?) {
            super.visit(version, access, name?.let(::desanitizeInternal), signature?.let(::desanitizeSignature),
                superName?.let(::desanitizeInternal), interfaces?.map(::desanitizeInternal)?.toTypedArray())
        }

        override fun visitModule(name: String?, access: Int, version: String?): org.objectweb.asm.ModuleVisitor? =
            super.visitModule(name?.let(::desanitizeInternal), access, version)

        override fun visitNestHost(nestHost: String?) {
            super.visitNestHost(nestHost?.let(::desanitizeInternal))
        }

        override fun visitNestMember(nestMember: String?) {
            super.visitNestMember(nestMember?.let(::desanitizeInternal))
        }

        override fun visitPermittedSubclass(permittedSubclass: String?) {
            super.visitPermittedSubclass(permittedSubclass?.let(::desanitizeInternal))
        }

        override fun visitOuterClass(owner: String?, name: String?, descriptor: String?) {
            super.visitOuterClass(owner?.let(::desanitizeInternal), name?.let(::desanitize), descriptor?.let(::desanitizeDesc))
        }

        override fun visitInnerClass(name: String?, outerName: String?, innerName: String?, access: Int) {
            super.visitInnerClass(name?.let(::desanitizeInternal), outerName?.let(::desanitizeInternal), innerName?.let(::desanitizeInternal), access)
        }

        override fun visitField(access: Int, name: String?, descriptor: String?, signature: String?, value: Any?): org.objectweb.asm.FieldVisitor? {
            return super.visitField(access, name?.let(::desanitize), descriptor?.let(::desanitizeDesc),
                signature?.let(::desanitizeSignature), value)
        }

        override fun visitMethod(access: Int, name: String?, descriptor: String?, signature: String?, exceptions: Array<String>?): MethodVisitor? {
            return DesanitizeMethodVisitor(
                super.visitMethod(access, name?.let(::desanitize), descriptor?.let(::desanitizeDesc),
                    signature?.let(::desanitizeSignature), exceptions?.map(::desanitizeInternal)?.toTypedArray())
            )
        }

        override fun visitAnnotation(descriptor: String?, visible: Boolean): AnnotationVisitor? =
            desanitizeAnnotationVisitor(super.visitAnnotation(descriptor?.let(::desanitizeDesc), visible))

        override fun visitTypeAnnotation(typeRef: Int, typePath: org.objectweb.asm.TypePath?, descriptor: String?, visible: Boolean): AnnotationVisitor? =
            desanitizeAnnotationVisitor(super.visitTypeAnnotation(typeRef, typePath, descriptor?.let(::desanitizeDesc), visible))

    }

    /** Rewrite a single .class file in place. Returns true when bytes changed. */
    fun rewriteClassFile(file: File): Boolean {
        val bytes = file.readBytes()
        val rewritten = rewrite(bytes)
        if (rewritten.contentEquals(bytes)) return false
        file.writeBytes(rewritten)
        return true
    }

    /** Rewrite a .class image; used by the tree rewriter and the tests. */
    fun rewrite(bytes: ByteArray): ByteArray {
        val reader = ClassReader(bytes)
        val writer = ClassWriter(ClassWriter.COMPUTE_MAXS)
        reader.accept(DesanitizeClassVisitor(writer), 0)
        return writer.toByteArray()
    }

    /** Rewrite every .class file under [dir] in place. */
    fun desanitizeTree(dir: File) {
        for (classFile in dir.walkTopDown().filter { it.isFile && it.extension == "class" }) {
            rewriteClassFile(classFile)
        }
    }
}
