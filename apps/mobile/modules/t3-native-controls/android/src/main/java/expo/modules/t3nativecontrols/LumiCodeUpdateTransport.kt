package expo.modules.t3nativecontrols

import java.io.ByteArrayOutputStream
import java.io.File
import java.io.InputStream
import java.net.URI
import java.util.concurrent.CancellationException
import javax.net.ssl.HttpsURLConnection

private const val RELEASES = "https://github.com/Anking8704/LumiCode/releases"
private const val MANIFEST = "mobile-latest.json"
private const val MIRROR = "https://hk.gh-proxy.org/"
private const val MAX_MANIFEST_BYTES = 64 * 1024
private val pages = Regex("""https://anking8704\.github\.io/LumiCode/updates/[a-zA-Z0-9_-]+\.json""")
private val manifestRelease = Regex("""/Anking8704/LumiCode/releases/download/v?[0-9]+\.[0-9]+\.[0-9]+/mobile-latest\.json""")

internal fun trustedManifest(url: String, redirects: String): Boolean =
  (redirects == "error" && pages.matches(url)) ||
    (redirects == "manual" && url == "$RELEASES/latest/download/$MANIFEST")

internal fun trustedApkUrl(url: String, name: String): Boolean {
  val direct = "$RELEASES/download/v${LumiCodeUpdateFiles.version(name)}/$name"
  return url == direct || url == MIRROR + direct
}

internal fun trustedRedirect(next: URI, apkName: String?): Boolean {
  if (next.scheme != "https" || next.rawUserInfo != null || next.port != -1 ||
    next.rawFragment != null || next.host == null
  ) return false
  return when (next.host) {
    "release-assets.githubusercontent.com", "objects.githubusercontent.com" -> true
    "github.com" -> if (apkName == null) {
      next.rawQuery == null && manifestRelease.matches(next.rawPath)
    } else trustedApkUrl(next.toString(), apkName)
    else -> false
  }
}

// Android's JS fetch implementations may follow redirects before JS sees the response.
internal class LumiCodeUpdateRequest(
  val id: String,
  private val openConnection: (URI) -> HttpsURLConnection = { it.toURL().openConnection() as HttpsURLConnection }
) {
  @Volatile private var cancelled = false
  @Volatile private var active: HttpsURLConnection? = null

  fun cancel() {
    cancelled = true
    active?.disconnect()
  }

  private fun checkActive() {
    if (cancelled) throw CancellationException("Update cancelled")
  }

  private fun <T> request(
    url: String,
    apkName: String?,
    redirects: Boolean,
    offset: Long = 0, size: Long = 0,
    read: (InputStream, Long, Long) -> T
  ): T {
    var target = URI(url)
    for (hop in 0..5) {
      checkActive()
      val connection = openConnection(target)
      active = connection
      try {
        checkActive()
        connection.instanceFollowRedirects = false
        connection.connectTimeout = 12_000
        connection.readTimeout = if (apkName == null) 12_000 else 30_000
        connection.useCaches = false
        connection.setRequestProperty("Accept-Encoding", "identity")
        if (offset > 0) connection.setRequestProperty("Range", "bytes=$offset-")
        val status = connection.responseCode
        if (status in listOf(301, 302, 303, 307, 308)) {
          require(redirects && hop < 5)
          val location = requireNotNull(connection.getHeaderField("Location"))
          target = target.resolve(location)
          require(trustedRedirect(target, apkName))
          continue
        }
        val start = when (status) {
          200 -> 0L
          206 -> {
            require(offset > 0 && connection.getHeaderField("Content-Range") == "bytes $offset-" + (size - 1) + "/$size")
            offset
          }
          else -> error("Unexpected update status $status")
        }
        return connection.inputStream.use { input -> read(input, connection.contentLengthLong, start) }
      } finally {
        active = null
        connection.disconnect()
      }
    }
    error("Too many redirects")
  }

  fun manifest(url: String, redirects: String): String {
    require(trustedManifest(url, redirects))
    return request(url, null, redirects == "manual") { input, length, _ ->
      require(length <= MAX_MANIFEST_BYTES)
      val bytes = ByteArrayOutputStream()
      val buffer = ByteArray(4096)
      while (true) {
        val count = input.read(buffer)
        if (count == -1) break
        require(bytes.size() + count <= MAX_MANIFEST_BYTES)
        bytes.write(buffer, 0, count)
      }
      bytes.toString("UTF-8")
    }
  }

  fun download(cache: File, url: String, name: String, expected: ApkDigest, progress: (Int) -> Unit): File {
    require(trustedApkUrl(url, name))
    checkActive()
    val part = LumiCodeUpdateFiles.partial(cache, name, expected)
    val offset = part.length()
    if (offset > 0) progress((offset * 100 / expected.size).toInt())
    if (offset == expected.size) {
      return LumiCodeUpdateFiles.save(part, name, ByteArray(0).inputStream(), expected, offset, ::checkActive, progress)
    }
    return request(url, name, true, offset, expected.size) { input, length, start ->
      require(length == -1L || length == expected.size - start)
      LumiCodeUpdateFiles.save(part, name, input, expected, start, ::checkActive, progress)
    }
  }
}
