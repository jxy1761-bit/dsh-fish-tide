/**
 * 潮汐 · 配置默认值（由 AstrBot 潮汐 1.1.0 _conf_schema.json 的纯陪伴部分移植）。
 */
export const DEFAULTS = {
  "binding": {
    "enabled": false,
    "mode": "纯陪伴",
    "owner_session": "",
    "persona_id": "",
    "display_name": "",
    "inject_context": false
  },
  "analysis": {
    "enabled": false,
    "provider": "",
    "model": "",
    "analysis_timeout": 35,
    "context_minutes": 15,
    "manual_limit": 0,
    "manual_days": 14,
    "reflect_enabled": false,
    "dream_enabled": false,
    "recall_enabled": false
  },
  "world": {
    "enabled": false,
    "base_url": "",
    "api_key": "",
    "api_key_env": "",
    "state_path": "",
    "notify_path": "",
    "now_path": "v1/now",
    "mcp_server": "",
    "roster": false,
    "rest_sync": false,
    "social_kin": "",
    "poll_seconds": 60,
    "wake_output": false,
    "auto_wake": false,
    "idle_min": 5,
    "gap_min": 5,
    "day_max": 200
  },
  "outreach": {
    "contact": false,
    "contact_provider": "",
    "contact_model": "",
    "contact_start": "",
    "contact_end": "",
    "contact_gap": 60,
    "contact_limit": 6,
    "contact_poll": 5,
    "max_idle_hours": 24
  },
  "plan": {
    "enabled": false,
    "folder": "",
    "world_enabled": false,
    "world_folder": ""
  },
  "community": {
    "enabled": false,
    "base_url": "",
    "api_key_env": "",
    "boards": []
  },
  "pairing": {
    "enabled": false,
    "node_id": "",
    "peer_node": "",
    "peer_url": "",
    "token": "",
    "token_env": "",
    "allow_manage": false,
    "shared_notes": false,
    "peer_diary": false,
    "timeout": 5,
    "panel_share": false,
    "direct": false,
    "send_notes": false,
    "receipts": false,
    "companion_peer_database": "",
    "peer_database": "",
    "peer_session": "",
    "peer_send_tools": "",
    "peer_report_tool": "",
    "world_receipts": false
  },
  "mood": {
    "base_joy": 55,
    "base_stress": 15,
    "base_fatigue": 28,
    "base_social": 48,
    "base_attachment": 50,
    "base_curiosity": 52,
    "base_reflection": 48,
    "base_duty": 50,
    "base_intimacy": 50,
    "mood_scale": 100,
    "stress_half": 5,
    "joy_half": 18,
    "fatigue_gain": 3,
    "fatigue_relief": 10,
    "peer_effect": 25,
    "peer_after_setback": 10,
    "peer_setback_minutes": 120,
    "peer_hour_limit": 50
  },
  "schedule": {
    "bedtime": "",
    "wake": "",
    "chat_minutes": 20,
    "rest_enabled": false,
    "rest_interval": 30,
    "rest_provider": "",
    "rest_model": ""
  },
  "diary": {
    "enabled": false,
    "folder": "",
    "write_enabled": false,
    "world_folder": "",
    "world_enabled": false,
    "world_write": false
  },
  "calendar": {
    "birthday": "",
    "met": ""
  },
  "tools": {
    "look": false,
    "budget_tool_enabled": false
  }
};

export const KINDS = ['日常', '习惯', '临时', '正式', '重要'];
export const AGREE_KINDS = KINDS;
export const BREACH_POINTS = { 日常: 2, 习惯: 2, 临时: 2, 正式: 6, 重要: 10 };

export function isObj(v) { return v && typeof v === 'object' && !Array.isArray(v); }
export function merge(base, over) {
  const out = { ...base };
  if (!isObj(over)) return out;
  for (const [k, v] of Object.entries(over)) {
    if (v === undefined) continue;
    out[k] = isObj(v) && isObj(base[k]) ? merge(base[k], v) : v;
  }
  return out;
}

export function num(value, low, high, fallback) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < low || value > high) return fallback;
  return value;
}
export function int(value, low, high, fallback) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < low || value > high) return fallback;
  return Math.trunc(value);
}

export function parseHM(text) {
  const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(text || '').trim());
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}
