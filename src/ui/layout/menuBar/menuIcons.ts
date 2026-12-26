import { createElement, type ReactElement } from 'react';

import {
  Blend, CircleDashed, ClipboardPaste, Clock3, CloudSun, Contrast, Copy, CopyPlus, Crop, Download, Droplet, Eye, FilePlus2, Folder,
  FolderOpen, Frame, Grid3x3, Grip, Image, ImagePlus, Layers, type LucideIcon, Merge, Move3d, Palette, PencilLine, Pipette, Printer, Redo2, Repeat2,
  RotateCw, Save, Scaling, Scissors, Search, Settings, Shapes, SquareDashed, SquareDashedMousePointer, SquarePlus, Sun, Triangle, Type,
  Undo2, UserRound, WandSparkles, Waves,
} from 'lucide-react';

import { NewFromPhotos } from '@/ui/icons/glyphs/file';
import { NewFrame } from '@/ui/icons/glyphs/layer';
import { SlidersHorizontal, Trash2 } from '@/ui/icons/startupIcons';

const picture = (icon: LucideIcon): ReactElement => createElement(icon, { size: 14 });

/** Keyed by menu, then by the row's command id, or its label where it declares none. Only the rows a person reaches for most. */
export const MENU_ICONS: Readonly<Record<string, ReactElement>> = Object.fromEntries(Object.entries<LucideIcon>({
  'File/New Canvas…': FilePlus2,
  'File/editor.file.new-from-photos': NewFromPhotos,
  'File/Open…': FolderOpen,
  'File/Open Recent…': Clock3,
  'File/Place as Layer…': ImagePlus,
  'File/editor.file.save-project': Save,
  'File/editor.file.export-as': Download,
  'File/editor.file.print': Printer,
  'Edit/editor.edit.undo': Undo2,
  'Edit/editor.edit.redo': Redo2,
  'Edit/editor.edit.cut-pixels': Scissors,
  'Edit/editor.edit.copy-composite': Copy,
  'Edit/editor.edit.paste-place-image': ClipboardPaste,
  'Edit/Free Transform': Move3d,
  'Edit/Content-Aware Fill': WandSparkles,
  'Edit/Fill & Retouch': WandSparkles,
  'Edit/Search Commands…': Search,
  'Edit/Preferences…': Settings,
  'Image/Auto Levels': WandSparkles,
  'Image/Auto Corrections': WandSparkles,
  'Image/Tone': Sun,
  'Image/Color': Palette,
  'Image/Image Size…': Scaling,
  'Image/Canvas Size…': Frame,
  'Image/Rotate & Flip': RotateCw,
  'Image/Crop to Selection': Crop,
  'Layer/New Layer…': SquarePlus,
  'Layer/New Adjustment Layer': SlidersHorizontal,
  'Layer/Add Text Layer…': Type,
  'Layer/New Frame': NewFrame,
  'Layer/Rename Layer…': PencilLine,
  'Layer/Duplicate': CopyPlus,
  'Layer/Delete Layer': Trash2,
  'Layer/Masks': CircleDashed,
  'Layer/Transform': Move3d,
  'Layer/Arrange': Layers,
  'Layer/Groups': Folder,
  'Layer/Merge': Merge,
  'Layer/Visibility, Lock & Label': Eye,
  'Select/All': SquareDashed,
  'Select/Invert': Contrast,
  'Select/editor.select.subject': UserRound,
  'Select/editor.select.background': Image,
  'Select/editor.select.sky': CloudSun,
  'Select/editor.select.sam2': SquareDashedMousePointer,
  'Select/editor.select.color-range': Pipette,
  'Select/editor.select.toggle-quick-mask': CircleDashed,
  'Select/editor.select.replace-background': Blend,
  'Filter/editor.filter.all-filters': WandSparkles,
  'Filter/editor.filter.repeat-last-filter': Repeat2,
  'Filter/Blur': Droplet,
  'Filter/Sharpen': Triangle,
  'Filter/Noise': Grip,
  'Filter/Pixelize': Grid3x3,
  'Filter/Stylize': Shapes,
  'Filter/Distort': Waves,
}).map(([row, icon]) => [row, picture(icon)]));
