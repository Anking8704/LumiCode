package expo.modules.t3nativecontrols

import android.content.Context
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.content.pm.Signature
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.util.concurrent.atomic.AtomicReference
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

class LumiCodeUpdateFileProvider : FileProvider()

class LumiCodeUpdatesModule : Module() {
  private val download = AtomicReference<LumiCodeUpdateRequest?>()
  private val context: Context
    get() = requireNotNull(appContext.reactContext).applicationContext

  override fun definition() = ModuleDefinition {
    Name("LumiCodeUpdates")
    Events("onUpdateProgress")

    OnDestroy { download.getAndSet(null)?.cancel() }

    AsyncFunction("fetchManifest").Coroutine { url: String, redirects: String ->
      withContext(Dispatchers.IO) { LumiCodeUpdateRequest("manifest").manifest(url, redirects) }
    }

    AsyncFunction("downloadApk").Coroutine { id: String, url: String, name: String, size: Int, sha256: String ->
      val request = LumiCodeUpdateRequest(id)
      check(download.compareAndSet(null, request))
      try {
        withContext(Dispatchers.IO) {
          request.download(context.cacheDir, url, name, ApkDigest(size.toLong(), sha256)) { percent ->
            sendEvent("onUpdateProgress", mapOf("id" to id, "percent" to percent))
          }.toURI().toASCIIString()
        }
      } finally {
        download.compareAndSet(request, null)
      }
    }

    AsyncFunction("cancelDownload").Coroutine { id: String ->
      withContext(Dispatchers.IO) { download.get()?.takeIf { it.id == id }?.cancel() }
    }

    AsyncFunction("sha256File").Coroutine { fileUri: String ->
      withContext(Dispatchers.IO) {
        val file = LumiCodeUpdateFiles.resolve(context.cacheDir, fileUri)
        val result = LumiCodeUpdateFiles.digest(file)
        mapOf("size" to result.size, "sha256" to result.sha256)
      }
    }

    AsyncFunction("deleteApk").Coroutine { fileUri: String ->
      withContext(Dispatchers.IO) {
        val file = LumiCodeUpdateFiles.resolve(context.cacheDir, fileUri)
        check(file.delete())
      }
    }

    AsyncFunction("canRequestPackageInstalls") { canInstall(context) }

    AsyncFunction("openInstallUnknownAppsSettings") {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        val activity = requireNotNull(appContext.currentActivity)
        activity.startActivity(Intent(
          Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
          Uri.fromParts("package", activity.packageName, null)
        ))
      }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("installApk").Coroutine { fileUri: String, size: Int, sha256: String, code: Int ->
      val app = context
      val uri = withContext(Dispatchers.IO) {
        val file = LumiCodeUpdateFiles.resolve(app.cacheDir, fileUri)
        // A permission-settings round trip can leave the file sitting in the cache for hours.
        LumiCodeUpdateFiles.requireDigest(file, ApkDigest(size.toLong(), sha256))
        if (!matchesApplication(app, file, code)) {
          file.delete()
          throw SecurityException("Unexpected APK identity")
        }
        FileProvider.getUriForFile(app, "${app.packageName}.updates.fileprovider", file)
      }
      withContext(Dispatchers.Main) {
        check(canInstall(app))
        val activity = requireNotNull(appContext.currentActivity)
        activity.startActivity(Intent(Intent.ACTION_VIEW).apply {
          setDataAndType(uri, "application/vnd.android.package-archive")
          addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        })
      }
    }
  }

  private fun canInstall(app: Context) =
    Build.VERSION.SDK_INT < Build.VERSION_CODES.O || app.packageManager.canRequestPackageInstalls()

  @Suppress("DEPRECATION")
  private fun matchesApplication(app: Context, file: File, code: Int): Boolean {
    val modern = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
    val flags = if (modern) PackageManager.GET_SIGNING_CERTIFICATES else PackageManager.GET_SIGNATURES
    val pm = app.packageManager
    val candidate = pm.getPackageArchiveInfo(file.path, flags) ?: return false
    val current = pm.getPackageInfo(app.packageName, flags)
    fun PackageInfo.signers(): Set<Signature> =
      (if (modern) signingInfo?.apkContentsSigners else signatures).orEmpty().toSet()
    fun PackageInfo.code() = if (modern) longVersionCode else versionCode.toLong()
    val installed = current.signers()
    return candidate.packageName == app.packageName && candidate.code() == code.toLong() &&
      candidate.code() >= current.code() &&
      candidate.versionName == LumiCodeUpdateFiles.version(file.name) &&
      installed.isNotEmpty() && candidate.signers() == installed
  }
}
