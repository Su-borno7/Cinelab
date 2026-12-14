package com.cinelab.bridge

import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Test
import org.objectweb.asm.ClassReader
import org.objectweb.asm.ClassWriter
import org.objectweb.asm.Opcodes

class NameDesanitizerTest {

    /** Emit a minimal .class with the given static method names. */
    private fun classWithMethods(vararg methods: Pair<String, String>): ByteArray {
        val cw = ClassWriter(ClassWriter.COMPUTE_MAXS)
        cw.visit(Opcodes.V11, Opcodes.ACC_PUBLIC, "com/example/Sample", null, "java/lang/Object", null)
        cw.visitField(Opcodes.ACC_PUBLIC or Opcodes.ACC_STATIC, "plain_field", "I", null, null)?.visitEnd()
        cw.visitField(Opcodes.ACC_PUBLIC or Opcodes.ACC_STATIC, "field_PZfE49U", "I", null, null)?.visitEnd()
        for ((name, desc) in methods) {
            val mv = cw.visitMethod(Opcodes.ACC_PUBLIC or Opcodes.ACC_STATIC, name, desc, null, null)
            mv.visitCode()
            if (desc.endsWith(")V")) {
                mv.visitInsn(Opcodes.RETURN)
            } else {
                mv.visitInsn(Opcodes.ACONST_NULL)
                mv.visitInsn(Opcodes.ARETURN)
            }
            mv.visitMaxs(1, 0)
            mv.visitEnd()
        }
        cw.visitEnd()
        return cw.toByteArray()
    }

    private fun methodNames(bytes: ByteArray): Set<String> {
        val names = mutableSetOf<String>()
        ClassReader(bytes).accept(object : org.objectweb.asm.ClassVisitor(Opcodes.ASM9) {
            override fun visitMethod(access: Int, name: String, descriptor: String, signature: String?, exceptions: Array<out String>?): org.objectweb.asm.MethodVisitor? {
                names.add(name)
                return null
            }
        }, 0)
        return names
    }

    private fun fieldNames(bytes: ByteArray): Set<String> {
        val names = mutableSetOf<String>()
        ClassReader(bytes).accept(object : org.objectweb.asm.ClassVisitor(Opcodes.ASM9) {
            override fun visitField(access: Int, name: String, descriptor: String, signature: String?, value: Any?): org.objectweb.asm.FieldVisitor? {
                names.add(name)
                return null
            }
        }, 0)
        return names
    }

    @Test
    fun `restores the dashed kotlin value-class member names`() {
        val input = classWithMethods(
            "constructor_impl" to "(Ljava/lang/Object;)Ljava/lang/Object;",
            "box_impl" to "(Ljava/lang/Object;)Lkotlin/Result;",
            "exceptionOrNull_impl" to "(Lkotlin/Result;)Ljava/lang/Throwable;",
            "isFailure_impl" to "(Lkotlin/Result;)Z",
            "constructor_impl\$default" to "(Ljava/lang/Object;ILjava/lang/Object;)Ljava/lang/Object;",
            "foo_PZfE49U" to "(Lkotlin/Result;)V",
            "foo_PZfE49U\$default" to "(Lkotlin/Result;ILjava/lang/Object;)V",
            "access\$getValue_impl" to "(Lkotlin/Result;)Ljava/lang/Object;",
            "ordinary_name" to "()V",          // underscore but not a mangling shape: unchanged
            "plainMethod" to "()V",
        )
        val out = NameDesanitizer.rewrite(input)
        assertEquals(
            setOf(
                "constructor-impl",
                "box-impl",
                "exceptionOrNull-impl",
                "isFailure-impl",
                "constructor-impl\$default",
                "foo-PZfE49U",
                "foo-PZfE49U\$default",
                "access\$getValue-impl",
                "ordinary_name",
                "plainMethod",
            ),
            methodNames(out),
        )
        assertEquals(setOf("plain_field", "field-PZfE49U"), fieldNames(out))
    }

    @Test
    fun `rejects the underscore intrinsic the desktop app reported`() {
        val input = classWithMethods(
            "constructor_impl" to "(Ljava/lang/Object;)Ljava/lang/Object;",
        )
        val out = NameDesanitizer.rewrite(input)
        // The JVM must now see the dashed name the real kotlin-stdlib provides.
        org.junit.jupiter.api.Assertions.assertTrue(
            methodNames(out).contains("constructor-impl"),
            "constructor-impl must be restored",
        )
        org.junit.jupiter.api.Assertions.assertFalse(
            methodNames(out).contains("constructor_impl"),
            "constructor_impl must not remain",
        )
    }

    @Test
    fun `desanitize is shape-aware and stable on unrelated names`() {
        val cases = mapOf(
            "constructor_impl" to "constructor-impl",
            "constructor_impl\$default" to "constructor-impl\$default",
            "foo_PZfE49U" to "foo-PZfE49U",
            "foo_PZfE49U\$default" to "foo-PZfE49U\$default",
            "foo_JkvqDOU\$\$inlined\$runCatching\$lambda\$1" to "foo-JkvqDOU\$\$inlined\$runCatching\$lambda\$1",
            "ordinary_name" to "ordinary_name",
            "a_bcdefgh" to "a_bcdefgh",       // 7 lower-case letters: an ordinary word, not a hash
            "default_headers" to "default_headers",
            "extract_quality" to "extract_quality",
            "MODE_PRIVATE" to "MODE_PRIVATE",   // constants are never mangled
            "foo_aB3dE5g" to "foo-aB3dE5g",
            "snake_case_id_ok" to "snake_case_id_ok",
            "run" to "run",
            "getValue_impl" to "getValue-impl",
        )
        for ((input, expected) in cases) {
            assertEquals(expected, NameDesanitizer.desanitize(input), "desanitize($input)")
        }
    }
}
