package expo.modules.t3agentnotifications

import android.app.Service
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat

class CompanionService : Service() {
  companion object {
    private const val ID = 73002
    private const val STOP = "lumicode.stopCompanion"
    @Volatile var running = false
      private set
    @Volatile var onChange: ((Boolean) -> Unit)? = null
    @Volatile var onProbe: (() -> Unit)? = null
    @Volatile private var card = emptyMap<String, String>()

    fun start(context: Context, data: Map<String, String>) {
      check(NotificationManagerCompat.from(context).areNotificationsEnabled())
      card = data
      ContextCompat.startForegroundService(context, Intent(context, CompanionService::class.java))
    }

    fun update(context: Context, data: Map<String, String>) {
      card = data
      if (running) NotificationManagerCompat.from(context).notify(ID, notification(context))
    }

    fun stop(context: Context) {
      context.stopService(Intent(context, CompanionService::class.java))
    }

    private fun notification(context: Context): android.app.Notification {
      val data = card
      val stop = PendingIntent.getService(context, ID,
        Intent(context, CompanionService::class.java).setAction(STOP),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
      return AgentNotifications.companionCard(context, data, stop)
    }
  }

  private val handler = Handler(Looper.getMainLooper())
  private val pulse = object : Runnable {
    override fun run() {
      if (!NotificationManagerCompat.from(this@CompanionService).areNotificationsEnabled()) {
        stopSelf()
        return
      }
      onProbe?.invoke()
      handler.postDelayed(this, 45000)
    }
  }

  override fun onBind(intent: Intent?) = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == STOP || card.isEmpty()) {
      stopSelf()
      return START_NOT_STICKY
    }
    try {
      startForeground(ID, notification(this))
      running = true
      onChange?.invoke(true)
      handler.removeCallbacks(pulse)
      handler.postDelayed(pulse, 45000)
    } catch (_: RuntimeException) {
      stopSelf()
    }
    return START_NOT_STICKY
  }

  override fun onTimeout(startId: Int, fgsType: Int) {
    stopSelf()
  }

  override fun onDestroy() {
    running = false
    card = emptyMap()
    handler.removeCallbacks(pulse)
    stopForeground(STOP_FOREGROUND_REMOVE)
    onChange?.invoke(false)
    super.onDestroy()
  }
}
