/** The choices of the Screenshot window. Apart from its layout, because the list of commands with values names them too. */
export const SCREENSHOT_SIZES = ['auto', 'post', 'slide', 'page'] as const;
export const SCREENSHOT_FRAMES = ['none', 'browser', 'window', 'phone', 'laptop'] as const;
export const SCREENSHOT_SHADOWS = ['none', 'soft', 'deep'] as const;
/** The ends of the sliders Space and Corners. */
export const SCREENSHOT_MAX_SPACE = 160;
export const SCREENSHOT_MAX_CORNERS = 40;
/** How many softened backgrounds are made from a screenshot's own colors. */
export const SCREENSHOT_SOFTENED_COUNT = 3;
