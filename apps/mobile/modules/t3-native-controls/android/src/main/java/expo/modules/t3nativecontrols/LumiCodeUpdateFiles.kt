package expo.modules.t3nativecontrols

import java.io.File
import java.io.InputStream
import java.net.URI
import java.security.MessageDigest

internal data class ApkDigest(val size: Long, val sha256: String)

internal object LumiCodeUpdateFiles {
  const val MAX_APK_BYTES = 512L * 1024 * 1024
  private const val BUFFER_BYTES = 64 * 1024
  private val apkName = Regex("""LumiCode-Mobile-([0-9]+\.[0-9]+\.[0-9]+)-arm64\.apk""")

  fun version(name: String): String =
    requireNotNull(apkName.matchEntire(name)).groupValues[1]

  fun directory(cache: File): File {
    val root = File(cache.canonicalFile, "updates")
    require(root.canonicalFile == root)
    check(root.isDirectory || root.mkdirs())
    return root
  }

  fun resolve(cache: File, uri: String): File {
    val location = URI(uri)
    require(location.scheme == "file" && location.rawAuthority == null &&
      location.rawFragment == null && location.rawQuery == null)
    val file = File(location)
    val root = directory(cache)
    require(file.parentFile?.canonicalFile == root && file.canonicalFile.parentFile == root)
    require(file.canonicalFile.name == file.name && file.isFile)
    version(file.name)
    return file.canonicalFile
  }

  fun digest(file: File): ApkDigest {
    val hash = MessageDigest.getInstance("SHA-256")
    var size = 0L
    file.inputStream().use { input ->
      val buffer = ByteArray(BUFFER_BYTES)
      while (true) {
        val count = input.read(buffer)
        if (count == -1) break
        size += count
        require(size <= MAX_APK_BYTES)
        hash.update(buffer, 0, count)
      }
    }
    val hex = hash.digest().joinToString("") { "%02x".format(it.toInt() and 0xff) }
    return ApkDigest(size, hex)
  }

  fun requireDigest(file: File, expected: ApkDigest) {
    if (file.length() != expected.size || digest(file) != expected) {
      file.delete()
      throw SecurityException("APK integrity check failed")
    }
  }

  fun partial(cache: File, name: String, expected: ApkDigest): File {
    version(name)
    require(expected.size in 1..MAX_APK_BYTES && Regex("[0-9a-f]{64}").matches(expected.sha256))
    val root = directory(cache)
    val part = File(root, "$name." + expected.size + "." + expected.sha256 + ".part")
    require(part.canonicalFile == part)
    root.listFiles()?.filter { it != part && (apkName.matches(it.name) || it.name.endsWith(".part")) }
      ?.forEach { it.delete() }
    if (part.length() > expected.size) check(part.delete())
    return part
  }

  fun save(
    part: File, name: String, input: InputStream, expected: ApkDigest, offset: Long,
    checkActive: () -> Unit, onProgress: (Int) -> Unit
  ): File {
    version(name)
    val target = File(part.parentFile, name)
    require(target.canonicalFile == target && part.canonicalFile == part)
    require(offset == 0L || offset == part.length())
    val size = expected.size
    var total = offset
    java.io.FileOutputStream(part, offset > 0).use { output ->
      val buffer = ByteArray(BUFFER_BYTES)
      var previous = -1
      while (true) {
        checkActive()
        val count = input.read(buffer)
        if (count == -1) break
        total += count
        require(total <= size)
        output.write(buffer, 0, count)
        val percent = (100 * total / size).toInt()
        if (previous != percent) {
          onProgress(percent)
          previous = percent
        }
      }
    }
    checkActive()
    require(total == size)
    requireDigest(part, expected)
    checkActive()
    check(part.renameTo(target))
    return target
  }
}
