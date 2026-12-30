/**
 * A box as the prompt of the on-device object model (promptObjectModel.ts). Its published constants hold only the token of a
 * point; these are the two tokens of a box's corners, from the same SAM 2.1 Hiera-Tiny weights (Meta, Apache-2.0), whose point
 * token and position matrix are those of the constants file to the bit. A box is just two tokens, all that the decoder takes.
 */
import { PROMPT_OBJECT_INPUT_SIZE, PROMPT_OBJECT_TOKEN_WIDTH } from './promptObjectModel';
import { encodePointToken, type Sam2PromptConstants } from './sam2PromptEncode';

/** 512 numbers of 16 bits, in steps of 2^-15: the upper left corner, then the lower right. */
const STEP = 3.0517578125e-05, CORNERS = '1P5hA00AUPwd6HjxV/1lIw8UpQgR+woFFwHbAkQCtBlVBNvpTPycAYoAvv86/tn4XxBdCnsSgA7tMOvzJgA094jlyPbKGFv/WRsgEZ0Q8fMbCmsPWP6+H4nnTBYeIUbuUgTtC9LrygBnAuIWJxxVB4Yag+q7/3EIIRhDArUff/j4Fy4eGPzRGfcPTuUTAAD/Mf+w/aEoivYB+ATxEP0x+K3z+wBn8nT+BQJD4cD+WfqL+1r/AgeyCWnykPoyBKgbDhxaKj4AywBB+RTpZ/0Z8q4H5foPGOL01wNn/CH7kvHP7R4gxth8G6AQhAsP4HMALf3VAXwACQfd/FYPovXHAAcCkgFVDdUFuujT/LAGLP5fGf4UDw75+7D8vwHzAC/m7BgCE6XpMxzFCR4BrQAh5AwYjgbA/F4Qk/vf9XkBoPsL4gkAFeZ5AUcaIRi4Jw8R/e8WASj9OiYNESYQWPLT7kP3qvnu2wr8WQTtDRAjPicJ2tXpIASh50wNzhLg8UPruN+iEVr6PQvC4KYMzt+P8HEJHf+bB4z9F/7vHRr/owEUDJP9Kg+6//cAJBtkAYYBlfFiBr4IcxOV3FP/ROK9GBYVju6j/18EsB4h9R4UcOgJ4ScCxxeeAcX+ChOS8rD2gRE56TPimvEo697/SvCXCXgMIfXs/7D7uv9aBs7t9vltAvYBJfZeBBwTfuglGJ8s5gTLDPfwzCH7+r76YvvU9VgHfyYB/FwNPhZwAa4HchKF/7ff1Bhj3+3lS/0/+gMTayZJAQzqs/yB/jrzZ+xwDPEIBv25/ubkYCts5o3gpgjZAaXubBms/RkFsvB8Fl8B+fRKI63/HPrd8XUQr/VI/EkJYCtp9/0cBPdY6Sr4uPRR8L7+vOTqBlQDHxoIGb0DSQD1/SUMNwB//70X2f61Ahf6Fg9qAor6BwaTAFT2CuQa5+PXxgCo/dX51Aif/3oV2y5j/y39Pekj/z7vRiAtC2AIgu1eFHcFOgf4COIZrvs+38kOKv2m+T8HCviP8MX/mvqiEaECpf/sH8wdef+E4QQBJuxlAvsRJ/1k+dID5gzM7+f1pOS2BBkRRvxcAI8VRgSp+/gczfI49ZoGY/hCChwnt/cRBtEE/ddTBQnzL/8T/rcKOQLX4h3kPOj2FAn6o/5q8xEilARd+kHyr+O051og3Q6UGtIUkx+d5nL3DQbCHNnmRATI/e0bL93UDIIVXfRzAu8KQwiGA5zpoQDzI6sKofrL7XIBXACnGEQC9gKHCPb7CQk/5SkjwfZA63PoZeqy+nkAMAGc9Yrr1s2tE1MYkgRS8T7lE/89CqIGwfwo6IQYxR+r8lgShikO8hMANfSoDJIA7gO4AeAORP4G/w==';

export interface PromptBox { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }

/** `box` in pixels of a picture of `width` by `height`. */
export function encodeBoxPrompt(constants: Sam2PromptConstants, { bottom, left, right, top }: PromptBox, width: number, height: number): Float32Array {
  if (!(right > left && bottom > top && width > 0 && height > 0)) throw new Error('Invalid box for the object selector.');
  const bytes = Uint8Array.from(atob(CORNERS), (one) => one.charCodeAt(0)), read = new DataView(bytes.buffer), corners = Float32Array.from({ length: bytes.length / 2 }, (_, n) => read.getInt16(n * 2, true) * STEP), out = new Float32Array(2 * PROMPT_OBJECT_TOKEN_WIDTH), by = PROMPT_OBJECT_INPUT_SIZE;
  [[left, top], [right, bottom]].forEach(([x, y], n) => { encodePointToken({ ...constants, pointEmbed: corners.subarray(n * PROMPT_OBJECT_TOKEN_WIDTH, (n + 1) * PROMPT_OBJECT_TOKEN_WIDTH) }, x! * by / width, y! * by / height, out, n * PROMPT_OBJECT_TOKEN_WIDTH); });
  return out;
}
