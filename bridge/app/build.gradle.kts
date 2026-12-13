// Cinelab Bridge: loads .cs3 extensions on the JVM and exposes a small
// loopback HTTP API to the desktop app.
plugins {
    kotlin("jvm")
    application
}

kotlin {
    jvmToolchain(21)
}

dependencies {
    implementation(project(":cs-library"))
    implementation(project(":android-shim"))
    implementation("de.femtopedia.dex2jar:dex-translator:2.4.38")
    // Bytecode post-processing of the dex2jar output: restore Kotlin value-class
    // member names (dex2jar mangles '-' to '_'). See NameDesanitizer.kt.
    implementation("org.ow2.asm:asm:9.5")
    implementation("org.ow2.asm:asm-commons:9.5")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-core:1.11.0")
    implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.11.0")
    implementation("com.fasterxml.jackson.module:jackson-module-kotlin:2.13.1")
    // Plugin classes are verified with the shim on the classloader; disabling
    // bytecode verification matches what the Android runtime tolerates for
    // dex2jar output (missing reference types).
    testImplementation(kotlin("test"))
    testImplementation("org.junit.jupiter:junit-jupiter:5.10.2")
    testRuntimeOnly("org.junit.platform:junit-platform-launcher")
}

application {
    applicationName = "cinelab-bridge"
    mainClass.set("com.cinelab.bridge.Main")
    applicationDefaultJvmArgs = listOf(
        "-XX:+UnlockDiagnosticVMOptions",
        "-XX:-BytecodeVerificationRemote",
        "-Dstdout.encoding=UTF-8",
        "-Dstderr.encoding=UTF-8",
    )
}

tasks.test {
    useJUnitPlatform()
}
