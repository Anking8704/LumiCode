package expo.modules.t3nativecontrols

import java.io.File
import java.net.URI
import java.security.MessageDigest
import java.security.cert.Certificate
import javax.net.ssl.HttpsURLConnection
import java.util.concurrent.CancellationException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class LumiCodeUpdateTest {
  @get:Rule val temp = TemporaryFolder()

  private val name = "LumiCode-Mobile-0.2.3-arm64.apk"
  private val base = "https://github.com/Anking8704/LumiCode/releases"
  private val manifest = "mobile-latest.json"
  private val pages = "https://anking8704.github.io/LumiCode/updates/$manifest"
  private val apk = "$base/download/v0.2.3/$name"

  private fun digest(bytes: ByteArray) = ApkDigest(bytes.size.toLong(),
    MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) })

  @Test
  fun streamsMultipleBuffersAndDeletesMismatchedBytes() {
    val bytes = ByteArray(65536 * 4 + 91) { it.toByte() }
    val events = mutableListOf<Int>()
    val file = LumiCodeUpdateFiles.save(
      LumiCodeUpdateFiles.partial(temp.root, name, digest(bytes)), name, bytes.inputStream(), digest(bytes), 0, {}, events::add
    )
    assertEquals(file.canonicalFile, LumiCodeUpdateFiles.resolve(temp.root, file.toURI().toString()))
    val expected = MessageDigest.getInstance("SHA-256").digest(bytes)
      .joinToString("") { "%02x".format(it) }
    val digest = ApkDigest(bytes.size.toLong(), expected)
    assertEquals(digest, LumiCodeUpdateFiles.digest(file))
    LumiCodeUpdateFiles.requireDigest(file, digest)
    assertTrue(events.first() in 1..99)
    assertEquals(100, events.last())
    bytes[65536]++
    file.writeBytes(bytes)
    assertThrows(SecurityException::class.java) { LumiCodeUpdateFiles.requireDigest(file, digest) }
    assertFalse(file.exists())
  }

  @Test
  fun rejectsNonUpdateFilesSiblingPrefixesAndTraversal() {
    val cache = temp.root
    val updates = LumiCodeUpdateFiles.directory(cache)
    val sibling = temp.newFolder("updates-other")
    val other = File(sibling, name).apply { writeText("other") }
    val arbitrary = File(updates, "other.apk").apply { writeText("bad") }
    val traversal = File(updates, "../updates-other/$name")
    val nested = File(temp.newFolder("updates", "sub"), name).apply { writeText("bad") }
    for (file in listOf(other, arbitrary, traversal, nested)) {
      assertThrows(IllegalArgumentException::class.java) {
        LumiCodeUpdateFiles.resolve(cache, file.toURI().toString())
      }
    }
    assertThrows(IllegalArgumentException::class.java) {
      LumiCodeUpdateFiles.resolve(cache, "content://com.lumicode.app.fileprovider/updates/$name")
    }
    assertTrue(other.exists())
  }

  @Test
  fun resumesOnMirrorOrReplacesOnFullReply() {
    val bytes = ByteArray(65538) { it.toByte() }
    val expected = digest(bytes)
    for (resume in listOf(true, false)) {
      val part = LumiCodeUpdateFiles.partial(temp.root, name, expected)
      var cancelled = false
      assertThrows(CancellationException::class.java) {
        LumiCodeUpdateFiles.save(part, name, bytes.inputStream(), expected, 0,
          { if (cancelled) throw CancellationException() }, { cancelled = true })
      }
      assertEquals(65536L, part.length())
      val invalid = LumiCodeUpdateRequest("invalid") { Reply(it, range = "bytes 1-2/65538") }
      assertThrows(IllegalArgumentException::class.java) { invalid.download(temp.root, apk, name, expected) {} }
      val reply = if (resume) Reply(URI(apk), bytes = bytes.copyOfRange(65536, 65538),
        range = "bytes 65536-65537/65538") else Reply(URI(apk), bytes = bytes)
      val request = LumiCodeUpdateRequest("resume") { reply }
      val file = request.download(temp.root, "https://hk.gh-proxy.org/$apk", name, expected) {}
      assertEquals("bytes=65536-", reply.getRequestProperty("Range"))
      assertTrue(file.readBytes().contentEquals(bytes))
    }
  }

  @Test
  fun isolatesChangedDigestAndNeverPublishesInvalidBytes() {
    val expected = digest(byteArrayOf(1, 2))
    val first = LumiCodeUpdateFiles.partial(temp.root, name, digest(byteArrayOf(2, 1)))
    first.writeBytes(byteArrayOf(2))
    val part = LumiCodeUpdateFiles.partial(temp.root, name, expected)
    assertFalse(first.exists())
    assertThrows(IllegalArgumentException::class.java) {
      LumiCodeUpdateFiles.save(part, name, byteArrayOf(1).inputStream(), expected, 0, {}, {})
    }
    assertEquals(1L, part.length())
    assertThrows(SecurityException::class.java) {
      LumiCodeUpdateFiles.save(part, name, byteArrayOf(3).inputStream(), expected, 1, {}, {})
    }
    assertFalse(part.exists())
    assertFalse(File(part.parentFile, name).exists())
  }

  private class Reply(
    location: URI,
    private val redirect: String? = null,
    private val bytes: ByteArray = byteArrayOf(), private val range: String? = null
  ) : HttpsURLConnection(location.toURL()) {
    var closed = false
    override fun getResponseCode(): Int {
      assertFalse(instanceFollowRedirects)
      assertTrue(connectTimeout in 1..12000)
      assertTrue(readTimeout in 1..30000)
      assertEquals("identity", getRequestProperty("Accept-Encoding"))
      return if (range != null) 206 else if (redirect == null) 200 else 302
    }
    override fun getHeaderField(name: String) = if (name == "Location") redirect else if (name == "Content-Range") range else null
    override fun getContentLengthLong() = bytes.size.toLong()
    override fun getInputStream() = bytes.inputStream()
    override fun connect() {}
    override fun disconnect() { closed = true }
    override fun usingProxy() = false
    override fun getCipherSuite() = "TLS"
    override fun getLocalCertificates() = null
    override fun getServerCertificates() = emptyArray<Certificate>()
  }

  @Test
  fun refusesPagesRedirectsAndStopsBeforeContactingAnUntrustedHost() {
    for ((source, mode) in listOf(pages to "error", "$base/latest/download/$manifest" to "manual")) {
      val visited = mutableListOf<URI>()
      val request = LumiCodeUpdateRequest("check") {
        visited.add(it)
        Reply(it, redirect = if (mode == "error") "$base/download/v0.2.3/$manifest" else "https://evil.example/body")
      }
      assertThrows(IllegalArgumentException::class.java) { request.manifest(source, mode) }
      assertEquals(listOf(URI(source)), visited)
    }
    val oversized = LumiCodeUpdateRequest("large") { Reply(it, bytes = ByteArray(65537)) }
    assertThrows(IllegalArgumentException::class.java) { oversized.manifest(pages, "error") }
  }

  @Test
  fun followsOnlyVerifiedReleaseHopsAndStreamsIntoPrivateCache() {
    val asset = "https://release-assets.githubusercontent.com/asset?sig=confirmed"
    val bytes = ByteArray(65537) { (it % 209).toByte() }
    val json = """{"size":${bytes.size}}"""
    val replies = mutableListOf<Reply>()
    val request = LumiCodeUpdateRequest("transfer") { target ->
      when (target.toString()) {
        "$base/latest/download/$manifest" -> Reply(target, "/Anking8704/LumiCode/releases/download/v0.2.3/$manifest")
        "$base/download/v0.2.3/$manifest" -> Reply(target, "$asset&json")
        "$asset&json" -> Reply(target, bytes = json.toByteArray())
        apk -> Reply(target, asset)
        asset -> Reply(target, bytes = bytes)
        else -> error("Unexpected URL")
      }.also { replies.add(it) }
    }
    assertEquals(json, request.manifest("$base/latest/download/$manifest", "manual"))
    val progress = mutableListOf<Int>()
    val file = request.download(temp.root, apk, name, digest(bytes), progress::add)
    assertEquals(File(temp.root.canonicalFile,"updates/$name"), file)
    assertTrue(file.readBytes().contentEquals(bytes))
    assertEquals(listOf(99, 100), progress)
    assertEquals(5, replies.size)
    assertTrue(replies.all { it.closed })
    request.cancel()
    assertThrows(CancellationException::class.java) { request.manifest(pages, "error") }
    assertEquals(5, replies.size)
  }

  @Test
  fun pinsManifestOriginAndEveryRedirectBeforeOpeningTheConnection() {
    assertTrue(trustedManifest(pages, "error"))
    assertFalse(trustedManifest(pages, "manual"))
    assertFalse(trustedManifest("https://hk.gh-proxy.org/$pages", "error"))
    assertTrue(trustedManifest("$base/latest/download/$manifest", "manual"))
    assertTrue(trustedRedirect(URI("$base/download/v0.2.3/$manifest"), null))
    assertTrue(trustedApkUrl(apk, name))
    assertTrue(trustedApkUrl("https://hk.gh-proxy.org/$apk", name))
    assertFalse(trustedApkUrl(apk.replace("Anking8704", "untrusted"), name))
    assertTrue(trustedRedirect(URI("https://release-assets.githubusercontent.com/asset?sig=1"), name))
    for (bad in listOf(
      "https://github.com/pingdotgg/t3code/releases/download/v0.2.3/$manifest",
      "https://objects.githubusercontent.com.evil.example/asset",
      "https://github.com@objects.githubusercontent.com/asset",
      "http://objects.githubusercontent.com/asset",
      "https://objects.githubusercontent.com:444/asset",
      "https://hk.gh-proxy.org/$apk"
    )) {
      assertFalse(trustedRedirect(URI(bad), null))
      assertFalse(trustedRedirect(URI(bad), name))
    }
  }
}
