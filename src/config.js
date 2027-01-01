/**
 * Shared constants for the HUD Menu extension.
 */

export const MODULE_NAME = 'hud_menu';

/** Key of the prompt injected through setExtensionPrompt(). */
export const PROMPT_KEY = 'hud_menu';

/** Fence name used for the hidden JSON block in assistant replies. */
export const HUD_FENCE = 'hud-menu';

/** setExtensionPrompt() position: extension_prompt_types.IN_CHAT (public/script.js). */
export const HUD_PROMPT_POSITION = 1;

/** setExtensionPrompt() role: extension_prompt_roles.SYSTEM (public/script.js). */
export const HUD_PROMPT_ROLE = 0;

/** Extension id used by renderExtensionTemplateAsync() (folder name on GitHub install). */
export const EXTENSION_PATH = 'third-party/HUDMenu';

/** Template id passed to renderExtensionTemplateAsync(). */
export const TEMPLATE_ID = 'templates/hud';

export const TRACKER_TYPES = Object.freeze(['text', 'list', 'bar', 'group', 'value', 'image']);

/** How uploaded tracker icons are framed on the HUD. */
export const ICON_SHAPES = Object.freeze(['default', 'circle']);

/** Border styles of an Image tracker or Group image item. */
export const IMAGE_BORDERS = Object.freeze(['normal', 'round']);

/** Where a tracker background image is shown. */
export const BACKGROUND_MODES = Object.freeze(['none', 'card', 'split']);

/** Default opacity (0-1) of a newly chosen background image. */
export const DEFAULT_BACKGROUND_OPACITY = 0.4;

/** Where the subject list of a bar tracker comes from. */
export const SUBJECT_SOURCES = Object.freeze(['single', 'fixed', 'dynamic']);

/** Colors offered for bars, in order. */
export const METER_COLORS = Object.freeze(['#4caf6e', '#e88b3a', '#4f8ff7', '#e05252', '#9b6ef3', '#e26fa8']);

export const MAX_BARS = 9;
export const MAX_FIELDS = 12;
export const MAX_LIST_ENTRIES = 50;
export const MAX_GROUP_ITEMS = 20;

/** Default fields of a new List tracker: the first field is the summary title, the rest expand. */
export const DEFAULT_LIST_FIELDS = Object.freeze([
    Object.freeze({ key: 'title', label: 'Title' }),
    Object.freeze({ key: 'detail', label: 'Detail' }),
]);
export const MAX_SUBJECTS = 30;
export const MAX_SUBJECT_NAME_LENGTH = 40;
export const MAX_KEEP_REPLIES = 50;

/** Limits for the optional change indicator scan depth (number of AI replies compared). */
export const MIN_DELTA_DEPTH = 2;
export const MAX_DELTA_DEPTH = 50;
export const DEFAULT_DELTA_DEPTH = 2;

/** Legacy subject trackers dropped subjects after this many replies; kept for migration only. */
export const LEGACY_DEFAULT_KEEP_REPLIES = 3;

export const DEFAULT_BAR_COLOR = '#e05252';
export const DEFAULT_BAR_MIN = 0;
export const DEFAULT_BAR_MAX = 100;

export const MAX_LABEL_LENGTH = 60;
export const MAX_PROMPT_LENGTH = 8000;
export const MAX_UNIT_LENGTH = 24;

/** Font size percentages for trackers and Group items (100% = normal size). */
export const MIN_FONT_SIZE = 25;
export const MAX_FONT_SIZE = 250;
export const DEFAULT_FONT_SIZE = 100;
/** Preset choices shown in the Font size selectors. */
export const FONT_SIZE_OPTIONS = Object.freeze([25, 50, 75, 85, 100, 115, 130, 150, 175, 200]);
export const MAX_EMOJI_LENGTH = 16;
export const MAX_TAB_NAME_LENGTH = 40;
export const MAX_PROFILE_NAME_LENGTH = 60;

/** How tracker values get updated: the roleplay AI writes the JSON block, or a separate tracker agent does. */
export const TRACKING_METHODS = Object.freeze(['default', 'custom-api']);
export const DEFAULT_TRACKING_METHOD = 'default';

/** How many chat messages the tracker agent reads (1-50, default 2). */
export const MIN_AGENT_SCAN_DEPTH = 1;
export const MAX_AGENT_SCAN_DEPTH = 50;
export const DEFAULT_AGENT_SCAN_DEPTH = 2;

/** Longest custom system prompt for the tracker agent (characters). */
export const MAX_AGENT_PROMPT_LENGTH = 20000;

/** Custom AI endpoints used by the tracker agent. */
export const MAX_ENDPOINTS = 10;
export const MAX_ENDPOINT_NAME_LENGTH = 60;
export const MAX_ENDPOINT_URL_LENGTH = 500;
export const MAX_ENDPOINT_MODEL_LENGTH = 200;

/** Largest profile export file accepted on import (bytes). */
export const MAX_PROFILE_IMPORT_BYTES = 25 * 1024 * 1024;
export const MAX_KEY_LENGTH = 40;

/** Uploaded icons are downscaled to this many pixels on the longest side. */
export const MAX_ICON_SIZE = 128;

/** Uploaded background images are downscaled to this many pixels on the longest side. */
export const MAX_BACKGROUND_SIZE = 2048;

/** Every file the extension stores starts with this prefix. */
export const ICON_FILE_PREFIX = 'hud_menu_icon_';

export const ICON_ACCEPT = 'image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif';

export const DEFAULT_SETTINGS = Object.freeze({
    version: 2,
    profiles: [],
    activeProfileId: null,
    tracking: {
        method: DEFAULT_TRACKING_METHOD,
        scanDepth: DEFAULT_AGENT_SCAN_DEPTH,
        systemPrompt: '',
        activeEndpointId: null,
        endpoints: [],
    },
    ui: {
        button: { x: null, y: null },
        buttonVisible: true,
    },
});
