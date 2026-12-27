<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import {
  BellOff,
  ChevronRight,
  Crop,
  ImagePlus,
  LockKeyhole,
  LogOut,
  MonitorSmartphone,
  SunMoon,
  Trash2,
} from "@lucide/vue";
import {
  ApiError,
  getAvatarSource,
  getBannerSource,
  getMyProfile,
  getProfileSettings,
  getShareLink,
  humanError,
  updateMyAvatar,
  updateMyProfile,
  updateProfileSettings,
  usernameConflict,
  type Background,
  type Banner,
  type Birthday,
  type BirthdayVisibility,
  type CurrentUser,
  type PrivacyScope,
  type Profile,
  type ProfileChange,
  type ProfilePrivacy,
  type ProfileSettings,
  type SettingsChange,
  type Theme,
  type Wallpaper,
} from "../../api";
import {
  fetchMedia,
  prepareUploads,
  profileCropFile,
  BANNER_ACCEPT,
  cropProfileBanner,
  type BannerCrop,
  type BannerRendition,
  MediaUploadError,
  type MediaUpload,
} from "../../messaging/media";
import type {
  ProfileAvatarReader,
  ProfileBannerReader,
} from "../../messaging/profileAvatars";
import { parseUsername } from "../../username";
import SegmentedControl from "../SegmentedControl.vue";
import AvatarFrame from "./AvatarFrame.vue";
import BackgroundEditor from "./BackgroundEditor.vue";
import ProfileCollection from "./ProfileCollection.vue";
import BirthdayEditor from "./Birthday.vue";
import type { ProfilePage } from "./titles";
import type { GroupEditing, GroupProfile } from "./groupProfile";
import { messagesError } from "../../messaging/http";
import ProfileCard from "./ProfileCard.vue";
import Appearance from "./Appearance.vue";
import Section from "./Section.vue";
import ChatAvatar from "../ChatAvatar.vue";
import { MediaViewer } from "../../ui/deferredDialogs";
import PresenceLabel from "../PresenceLabel.vue";
import type { PresenceActivity } from "../../messaging/presence";
import type { ToastKind } from "../../ui/toasts";
import { useProfilePhotoViewer } from "../../ui/profilePhotoViewer";
import { birthdayText } from "./birthday.js";
import "./profile-layout.css";
import ShareCode from "./ShareCode.vue";
import {
  DEFAULT_QR_BACKGROUND,
  qrStyle,
  type BackgroundDraft,
} from "./background.ts";

type EditorTarget =
  | {
      profile: Profile;
      user: CurrentUser;
      groupEditor?: never;
      selectedTheme: Theme;
    }
  | {
      profile: GroupProfile;
      user?: never;
      groupEditor: GroupEditing;
      selectedTheme?: never;
    };

const props = defineProps<
  EditorTarget & {
    selfPresence?: PresenceActivity;
    presencePending?: boolean;
    shiftingTheme?: boolean;
    heading?: HTMLElement;
    readAvatar: ProfileAvatarReader;
    readBanner: ProfileBannerReader;
    initialSettings?: ProfileSettings;
    logoutError?: string;
    loggingOut?: boolean;
  }
>();
const emit = defineEmits<{
  close: [];
  updated: [profile: Profile];
  settings: [settings: ProfileSettings];
  theme: [theme: Theme, option: HTMLInputElement];
  wallpaper: [value: Wallpaper];
  cancelTheme: [];
  logout: [];
  notice: [message: string, kind: ToastKind];
}>();
const stack = ref<ProfilePage[]>([props.groupEditor ? "edit" : "home"]);
const page = computed(() => stack.value.at(-1)!);
const direction = ref<"forward" | "back">("forward");
const scroll = ref<HTMLElement>();
const scrollPositions = new Map<ProfilePage, number>();
const focusOrigins = new Map<ProfilePage, string>();
const controller = new AbortController();
const busy = ref(false);
const retryBlocked = ref(false);
const saveBlocked = computed(() => busy.value || retryBlocked.value);
let retryTimer: ReturnType<typeof setTimeout>;
const error = ref("");
const settings = ref<ProfileSettings | undefined>(props.initialSettings);
watch(
  () => props.initialSettings,
  (value) => {
    if (value && (!settings.value || value.version >= settings.value.version))
      settings.value = value;
  },
);
const profile = computed(() => props.profile);
const presenceTime = ref(Date.now());
watch(
  () => props.selfPresence,
  (activity, _, cleanup) => {
    presenceTime.value = Date.now();
    if (!activity?.lastSeenAt || activity.online) return;
    const timer = window.setInterval(() => {
      presenceTime.value = Date.now();
    }, 60_000);
    cleanup(() => window.clearInterval(timer));
  },
  { immediate: true },
);
const { photoViewer, openPhoto, closePhoto } = useProfilePhotoViewer();
const draftName = ref("");
const draftNick = ref("");
const draftBio = ref("");
const draftBirthday = ref<Birthday | null>(null);
const privacy = ref<ProfilePrivacy>();
const birthdayVisibility = ref<BirthdayVisibility>("PARTIAL");
const bannerVisibility = ref<PrivacyScope>("ALL");
const wallpaper = ref<Wallpaper>("auto");
const usernameError = ref("");
const nameError = ref("");
const qrLink = ref("");
const qrState = ref<"loading" | "ready" | "unavailable" | "error">("loading");
let qrRequest: AbortController | undefined;
const sourceFile = ref<File>();
const cropped = ref<File>();
const sourceUrl = ref("");
const croppedUrl = ref("");
watch([page, () => profile.value.avatar_key, croppedUrl], () => {
  photoViewer.value = undefined;
});
const sourceKey = ref<string>();
const mediaKind = ref<"avatar" | "banner">("avatar");
const bannerPicker = ref<HTMLInputElement>();
const bannerEditor = ref<InstanceType<typeof BackgroundEditor>>();
const bannerDraft = ref<BackgroundDraft>();
const collectionSelection = ref<string>();
const bannerCrop = ref<BannerCrop>();
const flowPage = computed(() => {
  const current = page.value;
  return current === "home" || current === "edit" || current === "banner"
    ? current
    : undefined;
});
const flowProfile = computed(() => {
  if (props.groupEditor)
    return page.value === "banner"
      ? (bannerEditor.value?.previewProfile ?? profile.value)
      : profile.value;
  if (page.value === "edit")
    return { ...profile.value, display_name: draftName.value };
  if (page.value === "banner")
    return {
      ...(bannerEditor.value?.previewProfile ?? profile.value),
      display_name: stack.value.includes("edit")
        ? draftName.value
        : profile.value.display_name,
    };
  return profile.value;
});
const flowBannerAction = computed<"edit" | "crop" | "choose" | undefined>(
  () => {
    if (page.value === "edit") return "edit";
    if (page.value !== "banner") return;
    if (bannerEditor.value) return bannerEditor.value.bannerAction;
    if (bannerDraft.value && bannerDraft.value.mode !== "photo") return;
    if (
      bannerCrop.value ||
      profile.value.banner_source_key ||
      profile.value.banner?.kind === "collection"
    )
      return "crop";
    if (bannerDraft.value?.mode === "photo") return "choose";
  },
);
const flowPhotoPreview = computed(
  () =>
    page.value === "banner" &&
    (bannerEditor.value?.mode === "photo" ||
      (!bannerEditor.value && !!bannerCrop.value)),
);
const avatarCrop = ref<BannerCrop>();
const initialCrop = ref<BannerCrop>();
let bannerCropKey: string | undefined;
let bannerRendition: BannerRendition | undefined;
let originalUpload: MediaUpload | undefined;
let croppedUpload: MediaUpload | undefined;
const picker = ref<HTMLInputElement>();
const frame = ref<InstanceType<typeof AvatarFrame>>();
const dateEditor = ref<InstanceType<typeof BirthdayEditor>>();
type Mutation = { signature: string; key: string };
let profileMutation: Mutation | undefined,
  settingsMutation: Mutation | undefined,
  avatarMutation: Mutation | undefined;

function notify(message: string, failed = false) {
  emit("notice", message, failed ? "error" : "info");
}
function focusTitle() {
  props.heading
    ?.querySelector<HTMLElement>(".panel-top h1")
    ?.focus({ preventScroll: true });
}
function navigate(next: ProfilePage, fallbackFocus?: string) {
  if (next === page.value) return;
  if (page.value === "banner" && bannerEditor.value?.draft)
    bannerDraft.value = bannerEditor.value.draft;
  scrollPositions.set(page.value, scroll.value?.scrollTop ?? 0);
  focusOrigins.set(page.value, fallbackFocus ?? next);
  direction.value = "forward";
  error.value = "";
  stack.value.push(next);
  void nextTick(() => {
    if (scroll.value) scroll.value.scrollTop = 0;
    focusTitle();
  });
}
function back(force = false) {
  if (busy.value) return;
  if (!force && bannerEditor.value?.closePicker()) return;
  if (!force && dirtyPage()) {
    discardClosesProfile = false;
    confirmation.value = "discard";
    return;
  }
  if (page.value === "photo" || page.value === "banner") releasePhoto();
  if (page.value === "banner") bannerDraft.value = undefined;
  if (page.value === "appearance") emit("cancelTheme");
  if (page.value === "qr") qrRequest?.abort();
  if (stack.value.length === 1) {
    emit("close");
    return;
  }
  direction.value = "back";
  error.value = "";
  const previous = stack.value.pop();
  void nextTick(() => {
    if (scroll.value)
      scroll.value.scrollTop = scrollPositions.get(page.value) ?? 0;
    const focusKey = focusOrigins.get(page.value);
    const selector = focusKey
      ? `[data-profile-focus="${CSS.escape(focusKey)}"]`
      : undefined;
    const target =
      selector &&
      (scroll.value?.querySelector<HTMLElement>(selector) ??
        props.heading?.querySelector<HTMLElement>(`.panel-top ${selector}`));
    if (target) target.focus({ preventScroll: true });
    else focusTitle();
  });
  if (page.value === "qr" && previous === "privacy") void loadQr();
}
function requestClose() {
  if (busy.value || props.loggingOut) return;
  if (dirtyPage() || (stack.value.includes("edit") && editorDirty())) {
    discardClosesProfile = true;
    confirmation.value = "discard";
  } else emit("close");
}
defineExpose({ back, busy, requestClose, page, direction, enterEdit });
onMounted(focusTitle);
onUnmounted(() => {
  controller.abort();
  qrRequest?.abort();
  clearTimeout(retryTimer);
  releasePhoto();
  emit("cancelTheme");
});

function releasePhoto() {
  if (sourceUrl.value) URL.revokeObjectURL(sourceUrl.value);
  if (croppedUrl.value) URL.revokeObjectURL(croppedUrl.value);
  sourceUrl.value = croppedUrl.value = "";
  sourceFile.value = cropped.value = undefined;
  originalUpload = croppedUpload = undefined;
  sourceKey.value = undefined;
  bannerCrop.value = undefined;
  avatarCrop.value = undefined;
  initialCrop.value = undefined;
  bannerCropKey = undefined;
  bannerRendition = undefined;
}
async function loadSettings() {
  try {
    const current = await getProfileSettings(controller.signal);
    controller.signal.throwIfAborted();
    settings.value = current;
    emit("settings", current);
  } catch (cause) {
    if (!controller.signal.aborted) error.value = humanError(cause);
  }
}
if (!props.groupEditor && !settings.value) void loadSettings();
function enterEdit() {
  draftName.value = profile.value.display_name;
  draftNick.value = profile.value.username ?? "";
  draftBio.value = profile.value.bio ?? "";
  draftBirthday.value = profile.value.birthday ?? null;
  usernameError.value = "";
  nameError.value = "";
  navigate("edit");
}
function enterPrivacy() {
  if (!settings.value) {
    void loadSettings();
    return;
  }
  privacy.value = { ...settings.value.privacy };
  birthdayVisibility.value = profile.value.birthday_visibility ?? "PARTIAL";
  bannerVisibility.value = profile.value.banner_visibility ?? "ALL";
  navigate("privacy");
}
function enterAppearance() {
  wallpaper.value = settings.value?.chat_background ?? "auto";
  navigate("appearance");
}
function enterPhoto() {
  releasePhoto();
  mediaKind.value = "avatar";
  navigate("photo");
}
function enterBanner() {
  releasePhoto();
  bannerDraft.value = undefined;
  mediaKind.value = "banner";
  navigate("banner");
}
function makeMutation(
  previous: Mutation | undefined,
  version: number,
  value: unknown,
) {
  const signature = JSON.stringify([version, value]);
  return previous?.signature === signature
    ? previous
    : { signature, key: crypto.randomUUID() };
}
function handleMutationConflict(cause: unknown) {
  if (!(cause instanceof ApiError) || cause.status !== 409) return undefined;
  if (cause.message === "Request is in progress" || cause.retryAt > 0) {
    error.value = "запрос ещё обрабатывается. повтори сохранение чуть позже.";
    retryBlocked.value = true;
    clearTimeout(retryTimer);
    retryTimer = setTimeout(
      () => {
        retryBlocked.value = false;
      },
      Math.max(1000, cause.retryAt - Date.now()),
    );
    return "processing";
  }
  if (cause.message === "Idempotency key conflict") {
    error.value = "ключ запроса уже использован. повтори сохранение.";
    return "key";
  }
  return cause.message === "Version conflict" ? "version" : undefined;
}
async function writeProfile(change: ProfileChange) {
  if (!Object.keys(change).length) return true;
  if (props.groupEditor) {
    if (!props.groupEditor.canCustomize || change.banner === undefined)
      return false;
    await props.groupEditor.save(
      {
        banner: change.banner,
        bannerSourceId: change.banner_source_key ?? null,
        bannerCrop: change.banner_crop ?? null,
      },
      controller.signal,
    );
    return true;
  }
  const current = props.profile;
  profileMutation = makeMutation(profileMutation, current.version, change);
  try {
    const saved = await updateMyProfile(
      current,
      change,
      controller.signal,
      profileMutation.key,
    );
    controller.signal.throwIfAborted();
    emit("updated", saved);
    profileMutation = undefined;
    return true;
  } catch (cause) {
    usernameError.value = usernameConflict(cause);
    if (!usernameError.value) {
      const conflict = handleMutationConflict(cause);
      if (conflict === "version") {
        emit("updated", await getMyProfile(controller.signal));
        profileMutation = undefined;
        error.value =
          "профиль изменился. проверь черновик и повтори сохранение.";
      } else if (conflict === "key") profileMutation = undefined;
      else if (!conflict) error.value = humanError(cause);
    }
    return false;
  }
}
async function writeSettings(change: SettingsChange) {
  if (!Object.keys(change).length) return true;
  const current = settings.value;
  if (!current) {
    error.value = "не удалось загрузить настройки";
    return false;
  }
  settingsMutation = makeMutation(settingsMutation, current.version, change);
  try {
    const saved = await updateProfileSettings(
      current,
      change,
      settingsMutation.key,
      controller.signal,
    );
    controller.signal.throwIfAborted();
    settings.value = saved;
    emit("settings", saved);
    settingsMutation = undefined;
    return true;
  } catch (cause) {
    const conflict = handleMutationConflict(cause);
    if (conflict === "version") {
      await loadSettings();
      settingsMutation = undefined;
      error.value = "настройки изменились. проверь выбор и повтори сохранение.";
    } else if (conflict === "key") settingsMutation = undefined;
    else if (!conflict) error.value = humanError(cause);
    return false;
  }
}
function editorError(cause: unknown) {
  if (cause instanceof MediaUploadError) return cause.message;
  if (
    props.groupEditor &&
    !(cause instanceof ApiError && cause.code.startsWith("storage."))
  )
    return messagesError(cause);
  return humanError(cause);
}
async function action(work: () => Promise<boolean>, close = true) {
  if (busy.value || retryBlocked.value) return;
  busy.value = true;
  error.value = "";
  try {
    const ok = await work();
    if (ok && !controller.signal.aborted) {
      busy.value = false;
      if (close) back(true);
      notify("сохранено");
    }
  } catch (cause) {
    if (!controller.signal.aborted) error.value = editorError(cause);
  } finally {
    busy.value = false;
  }
}
function saveEdit() {
  const group = props.groupEditor;
  if (group) {
    void action(() => group.submit(controller.signal));
    return;
  }
  const current = profile.value;
  const name = draftName.value.trim();
  nameError.value = name ? "" : "введи имя.";
  const { username, error: issue } = parseUsername(
    draftNick.value,
    current.username,
  );
  usernameError.value = issue;
  if (nameError.value || issue) {
    void nextTick(() =>
      scroll.value
        ?.querySelector<HTMLElement>('[aria-invalid="true"]')
        ?.focus(),
    );
    return;
  }
  const change: ProfileChange = {};
  const bio = draftBio.value.trim();
  if (name !== current.display_name) change.display_name = name;
  if (username && username !== current.username) change.username = username;
  if (bio !== (current.bio ?? "")) change.bio = bio;
  if (
    JSON.stringify(draftBirthday.value) !==
    JSON.stringify(current.birthday ?? null)
  )
    change.birthday = draftBirthday.value;
  void action(() => writeProfile(change));
}
function changeBirthday(value: (Birthday & { year?: number }) | null) {
  const date = value
    ? {
        day: value.day,
        month: value.month,
        ...(value.year ? { year: value.year } : {}),
      }
    : null;
  if (stack.value.includes("edit")) {
    draftBirthday.value = date;
    back(true);
  } else void action(() => writeProfile({ birthday: date }));
}
function savePrivacy() {
  if (!privacy.value || !settings.value) return;
  const profileChange: ProfileChange = {};
  if (
    birthdayVisibility.value !==
    (profile.value.birthday_visibility ?? "PARTIAL")
  )
    profileChange.birthday_visibility = birthdayVisibility.value;
  if (bannerVisibility.value !== (profile.value.banner_visibility ?? "ALL"))
    profileChange.banner_visibility = bannerVisibility.value;
  const change: Partial<ProfilePrivacy> = {};
  for (const key of Object.keys(privacy.value) as (keyof ProfilePrivacy)[]) {
    if (privacy.value[key] !== settings.value.privacy[key])
      change[key] = privacy.value[key];
  }
  void action(
    async () =>
      (await writeProfile(profileChange)) &&
      (await writeSettings(
        Object.keys(change).length ? { privacy: change } : {},
      )),
  );
}
function saveAppearance() {
  const change: SettingsChange = {};
  if (props.selectedTheme !== settings.value?.theme)
    change.theme = props.selectedTheme;
  if (wallpaper.value !== (settings.value?.chat_background ?? "auto"))
    change.chat_background = wallpaper.value;
  void action(() => writeSettings(change));
}
function saveBanner(value: Banner | null) {
  void action(() => writeProfile({ banner: value }));
}
function selectBanner(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (file) chooseBanner(file);
}
function chooseBanner(
  file: File,
  fallbackFocus = page.value === "collection"
    ? "recrop-collection"
    : "choose-banner",
) {
  try {
    const upload = prepareUploads([file], "profile_banner_source")[0];
    releasePhoto();
    mediaKind.value = "banner";
    sourceFile.value = file;
    originalUpload = upload;
    sourceUrl.value = URL.createObjectURL(file);
    if (page.value !== "crop") navigate("crop", fallbackFocus);
  } catch (cause) {
    error.value =
      cause instanceof Error ? cause.message : "не удалось открыть баннер";
  }
}
async function collectionFile(key: string) {
  const picture = new Image();
  picture.src = `/profile-banners/${key}.svg`;
  await picture.decode();
  const stage = document.createElement("canvas");
  stage.width = 1200;
  stage.height = 450;
  stage.getContext("2d")!.drawImage(picture, 0, 0, 1200, 450);
  const blob = await new Promise<Blob | null>((resolve) =>
    stage.toBlob(resolve, "image/webp", 0.94),
  );
  const file = profileCropFile(blob, true);
  if (!file) throw new Error("не удалось открыть баннер");
  return file;
}
async function frameCollection(key: string) {
  try {
    const file = await collectionFile(key);
    if (page.value !== "collection" || controller.signal.aborted) return;
    collectionSelection.value = key;
    chooseBanner(file);
  } catch {
    notify("не удалось открыть баннер", true);
  }
}
function saveCollection(key: string) {
  void action(() => writeProfile({ banner: { kind: "collection", key } }));
}
async function recropBanner() {
  mediaKind.value = "banner";
  if (sourceUrl.value) {
    initialCrop.value = bannerCrop.value;
    navigate("crop", "recrop-banner");
    return;
  }
  try {
    const banner = profile.value.banner;
    if (banner?.kind === "collection") {
      const file = await collectionFile(banner.key);
      if (page.value !== "banner" || controller.signal.aborted) return;
      chooseBanner(file, "recrop-banner");
      return;
    }
    const blob = props.groupEditor
      ? await props.groupEditor.source("banner", controller.signal)
      : await fetchMedia(
          await getBannerSource(controller.signal),
          controller.signal,
        );
    if (page.value !== "banner" || controller.signal.aborted) return;
    releasePhoto();
    sourceKey.value = profile.value.banner_source_key ?? undefined;
    sourceUrl.value = URL.createObjectURL(blob);
    initialCrop.value = profile.value.banner_crop ?? undefined;
    navigate("crop", "recrop-banner");
  } catch (cause) {
    error.value = editorError(cause);
  }
}
function commitBanner() {
  void action(async () => {
    if (!bannerCrop.value) return false;
    const sourceId =
      sourceKey.value ??
      (await originalUpload?.run(controller.signal))?.objectId;
    if (!sourceId) return false;
    sourceKey.value = sourceId;
    bannerRendition ??= await cropProfileBanner(
      sourceId,
      bannerCrop.value,
      (bannerCropKey ??= crypto.randomUUID()),
      controller.signal,
    );
    return writeProfile({
      banner: {
        kind: "file",
        object_id: bannerRendition.objectId,
        poster_id: bannerRendition.posterId,
      },
      banner_source_key: bannerRendition.sourceObjectId,
      banner_crop: bannerCrop.value,
    });
  });
}
async function openQr() {
  navigate("qr");
  await loadQr();
}
async function loadQr() {
  qrRequest?.abort();
  const request = new AbortController();
  qrRequest = request;
  error.value = "";
  qrState.value = "loading";
  qrLink.value = "";
  try {
    const link = await getShareLink(request.signal);
    if (request.signal.aborted) return;
    qrLink.value = link;
    qrState.value = "ready";
  } catch (cause) {
    if (request.signal.aborted) return;
    qrState.value =
      cause instanceof ApiError && cause.status === 404
        ? "unavailable"
        : "error";
    if (qrState.value === "error") error.value = humanError(cause);
  }
}
function saveQr(value: Banner) {
  if (value.kind === "color" || value.kind === "gradient")
    void action(() => writeSettings({ qr_background: value as Background }));
}
async function copy(value: string, message: string) {
  try {
    await navigator.clipboard.writeText(value);
    notify(message);
  } catch {
    notify("не удалось скопировать", true);
  }
}
function selectPhoto(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (file) choosePhoto(file);
}
function selectDroppedPhoto(event: DragEvent) {
  const file = event.dataTransfer?.files[0];
  if (file) choosePhoto(file);
}
function choosePhoto(file: File) {
  try {
    const [upload] = prepareUploads([file], "avatar");
    releasePhoto();
    sourceFile.value = file;
    originalUpload = upload;
    sourceUrl.value = URL.createObjectURL(file);
    if (page.value !== "crop") navigate("crop", "choose-photo");
  } catch (cause) {
    error.value =
      cause instanceof Error ? cause.message : "не удалось открыть фото";
  }
}
async function recrop() {
  if (sourceUrl.value && cropped.value) {
    initialCrop.value = avatarCrop.value;
    navigate("crop", "recrop");
    return;
  }
  try {
    const current = profile.value;
    if (props.groupEditor && !current.avatar_source_key && current.avatar_key) {
      // После передачи владения за рамкой кадра могут быть личные данные.
      // Новое кадрирование начинается с фото, доступного всем участникам.
      const visible = await props.readAvatar(
        current.user_id,
        current.avatar_key,
        controller.signal,
      );
      if (page.value !== "photo" || controller.signal.aborted) return;
      const file = profileCropFile(visible);
      if (file) choosePhoto(file);
      else error.value = "не удалось открыть фото";
      return;
    }
    const blob = props.groupEditor
      ? await props.groupEditor.source("avatar", controller.signal)
      : await fetchMedia(
          await getAvatarSource(controller.signal),
          controller.signal,
        );
    if (page.value !== "photo" || controller.signal.aborted) return;
    releasePhoto();
    sourceKey.value =
      profile.value.avatar_source_key ?? profile.value.avatar_key ?? undefined;
    sourceUrl.value = URL.createObjectURL(blob);
    initialCrop.value = profile.value.avatar_crop ?? undefined;
    navigate("crop", "recrop");
  } catch (cause) {
    error.value = editorError(cause);
  }
}
function cropReady(file: File, crop: BannerCrop) {
  cropped.value = file;
  if (mediaKind.value === "avatar") {
    croppedUpload = prepareUploads([file], "avatar")[0];
    avatarCrop.value = crop;
  } else {
    bannerCrop.value = crop;
    bannerCropKey = undefined;
    bannerRendition = undefined;
  }
  if (croppedUrl.value) URL.revokeObjectURL(croppedUrl.value);
  croppedUrl.value = URL.createObjectURL(file);
  // Готовый кадр из коллекции становится файлом в редакторе баннера.
  if (stack.value.at(-2) === "collection") stack.value.splice(-2, 1);
  back(true);
}
function commitAvatar(remove = false) {
  void action(async () => {
    let objectId: string | null = null;
    let sourceId = remove ? undefined : sourceKey.value;
    if (!remove) {
      if (!croppedUpload) return false;
      if (originalUpload)
        sourceId = (await originalUpload.run(controller.signal)).objectId;
      objectId = (await croppedUpload.run(controller.signal)).objectId;
    }
    if (props.groupEditor) {
      if (!props.groupEditor.canCustomize) return false;
      await props.groupEditor.save(
        {
          avatarObjectId: objectId,
          avatarSourceId: sourceId ?? null,
          avatarCrop: remove ? null : avatarCrop.value,
        },
        controller.signal,
      );
      releasePhoto();
      return true;
    }
    const current = props.profile;
    avatarMutation = makeMutation(avatarMutation, current.version, [
      objectId,
      sourceId,
      remove ? undefined : avatarCrop.value,
    ]);
    try {
      const saved = await updateMyAvatar(
        current.version,
        objectId,
        avatarMutation.key,
        controller.signal,
        sourceId,
        remove ? undefined : avatarCrop.value,
      );
      controller.signal.throwIfAborted();
      emit("updated", saved);
      avatarMutation = undefined;
      releasePhoto();
      return true;
    } catch (cause) {
      const conflict = handleMutationConflict(cause);
      if (conflict === "version") {
        emit("updated", await getMyProfile(controller.signal));
        avatarMutation = undefined;
        error.value = "профиль изменился. повтори сохранение фото.";
      } else if (conflict === "key") avatarMutation = undefined;
      else if (!conflict)
        error.value =
          cause instanceof ApiError && cause.status === 404
            ? "фото недоступно. выбери файл снова."
            : humanError(cause);
      return false;
    }
  });
}
const previewProfile = computed(() => ({
  ...profile.value,
  avatar_key:
    privacy.value?.who_can_see_avatar === "NOBODY"
      ? null
      : profile.value.avatar_key,
  bio: privacy.value?.who_can_see_bio === "NOBODY" ? null : profile.value.bio,
  banner: bannerVisibility.value === "NOBODY" ? null : profile.value.banner,
  birthday:
    birthdayVisibility.value === "NOBODY"
      ? null
      : profile.value.birthday && birthdayVisibility.value === "PARTIAL"
        ? {
            day: profile.value.birthday.day,
            month: profile.value.birthday.month,
          }
        : profile.value.birthday,
}));
const scopes = [
  { value: "ALL", label: "все" },
  { value: "NOBODY", label: "только я" },
] as const;
const birthdayScopes = computed<
  readonly { value: BirthdayVisibility; label: string }[]
>(() => [
  {
    value: "PARTIAL",
    label: profile.value.birthday?.year ? "без года" : "все",
  },
  ...(profile.value.birthday?.year
    ? [{ value: "ALL" as const, label: "с годом" }]
    : []),
  { value: "NOBODY", label: "только я" },
]);
const themes = [
  { value: "system", label: "системная" },
  { value: "light", label: "светлая" },
  { value: "dark", label: "тёмная" },
] as const;
const themeLabel = computed(
  () => themes.find((theme) => theme.value === props.selectedTheme)?.label,
);
function editMedia(page: "photo" | "banner") {
  if (props.groupEditor && !props.groupEditor.canCustomize) return;
  if (page === "photo") enterPhoto();
  else void enterBanner();
}
function inputNick(event: Event) {
  draftNick.value = (event.target as HTMLInputElement).value.replace(/^@+/, "");
  usernameError.value = "";
}
function changeWallpaper(value: string) {
  if (value === "auto" || value === "light" || value === "dark") {
    wallpaper.value = value;
    emit("wallpaper", value);
  }
}
function editorDirty() {
  if (props.groupEditor) return props.groupEditor.dirty;
  const current = profile.value;
  return (
    draftName.value !== current.display_name ||
    draftNick.value !== (current.username ?? "") ||
    draftBio.value !== (current.bio ?? "") ||
    JSON.stringify(draftBirthday.value) !==
      JSON.stringify(current.birthday ?? null)
  );
}
function dirtyPage() {
  const current = profile.value;
  if (page.value === "edit") return editorDirty();
  if (page.value === "photo") return !!cropped.value;
  if (page.value === "crop") return !!sourceUrl.value;
  if (page.value === "birthday") return !!dateEditor.value?.changed;
  if (page.value === "banner" || page.value === "qrstyle")
    return !!bannerEditor.value?.dirty;
  if (page.value === "appearance")
    return (
      props.selectedTheme !== settings.value?.theme ||
      wallpaper.value !== (settings.value?.chat_background ?? "auto")
    );
  if (page.value === "privacy")
    return (
      JSON.stringify(privacy.value) !==
        JSON.stringify(settings.value?.privacy) ||
      birthdayVisibility.value !== (current.birthday_visibility ?? "PARTIAL") ||
      bannerVisibility.value !== (current.banner_visibility ?? "ALL")
    );
  return false;
}
const confirmations = {
  avatar: [
    "удалить фото?",
    props.groupEditor
      ? "вместо фото появятся инициалы группы."
      : "вместо фото в профиле и чатах появятся инициалы.",
    "удалить",
  ],
  birthday: ["удалить дату?", "день рождения исчезнет из профиля.", "удалить"],
  banner: [
    "удалить баннер?",
    props.groupEditor
      ? "баннер исчезнет из группы. фото останется на месте."
      : "баннер исчезнет из профиля. фото останется на месте.",
    "удалить",
  ],
  logout: [
    "выйти из аккаунта?",
    "чтобы вернуться к чатам, нужно будет войти снова.",
    "выйти",
  ],
  discard: [
    "отменить изменения?",
    "ты потеряешь несохранённые правки.",
    "не сохранять",
  ],
} as const;
const confirmation = ref<keyof typeof confirmations>();
let discardClosesProfile = false;
let lastDock: { time: number; x: number; y: number } | undefined;
function rememberDock(event: MouseEvent) {
  if ((event.target as Element | null)?.closest(".action-dock button"))
    lastDock = { time: performance.now(), x: event.clientX, y: event.clientY };
}
function highlight(event: PointerEvent) {
  if (
    !event.isPrimary ||
    event.button !== 0 ||
    matchMedia("(prefers-reduced-motion: reduce)").matches ||
    !(event.target instanceof Element)
  )
    return;
  const button = event.target.closest(
    "button:is(.primary,.stop-controls .round,.zoom-tools .round):enabled",
  );
  if (!button || button.closest(".split-actions")) return;
  const box = button.getBoundingClientRect();
  const pulse = document.createElement("span");
  pulse.className = "glass-press";
  pulse.setAttribute("aria-hidden", "true");
  pulse.style.setProperty("--x", `${event.clientX - box.left}px`);
  pulse.style.setProperty("--y", `${event.clientY - box.top}px`);
  button.append(pulse);
  setTimeout(() => pulse.remove(), 460);
}
function requestLogout(event: MouseEvent) {
  const previous = lastDock;
  lastDock = undefined;
  if (
    event.detail &&
    previous &&
    performance.now() - previous.time < 500 &&
    Math.hypot(event.clientX - previous.x, event.clientY - previous.y) < 24
  )
    return;
  confirmation.value = "logout";
}
const confirmDialog = ref<HTMLDialogElement>();
watch(confirmation, async (value) => {
  if (value) {
    await nextTick();
    confirmDialog.value?.showModal();
  } else confirmDialog.value?.close();
});
function confirm() {
  const item = confirmation.value;
  confirmation.value = undefined;
  if (item === "avatar") commitAvatar(true);
  if (item === "birthday") changeBirthday(null);
  if (item === "banner") saveBanner(null);
  if (item === "logout") emit("logout");
  if (item === "discard") {
    if (discardClosesProfile) {
      emit("close");
      return;
    }
    if (page.value === "crop" && !cropped.value) releasePhoto();
    back(true);
  }
}
</script>

<template>
  <div
    class="profile-pane"
    :data-screen="page"
    :aria-label="groupEditor ? 'настройки группы' : 'мой профиль'"
    @pointerdown="highlight"
    @click.capture="rememberDock"
  >
    <div v-if="!groupEditor" class="panel-top" aria-hidden="true" />
    <div class="page-clip">
      <Transition
        :name="direction"
        @before-leave="(el) => ((el as HTMLElement).inert = true)"
      >
        <div
          ref="scroll"
          class="screen-content"
          :class="['screen-' + page, { 'screen-profile-flow': flowPage }]"
          :key="flowPage ? 'profile-flow' : page"
        >
          <ProfileCard
            v-if="flowPage"
            :profile="flowProfile"
            :email="user?.email"
            :can-edit-media="groupEditor?.canCustomize ?? true"
            :read-avatar="readAvatar"
            :read-banner="readBanner"
            :qr-available="
              !!profile.username &&
              settings?.privacy.who_can_find_by_username === 'ALL'
            "
            :flow-page="flowPage"
            :direction="direction"
            :banner-action="flowBannerAction"
            :banner-preview="flowPhotoPreview ? croppedUrl : undefined"
            :banner-source="
              flowPhotoPreview && bannerCrop && sourceUrl
                ? { url: sourceUrl, crop: bannerCrop }
                : undefined
            "
            allow-media-viewer
            @visit="editMedia"
            @crop="recropBanner"
            @choose="bannerPicker?.click()"
            @copy="copy"
            @qr="openQr"
            @birthday="navigate('birthday')"
          >
            <template v-if="!groupEditor" #status>
              <p class="peer-status">
                <PresenceLabel
                  :activity="selfPresence"
                  :pending="presencePending"
                  :now="presenceTime"
                />
              </p>
            </template>
            <template #home-settings>
              <Section class="menu">
                <button
                  class="row"
                  data-profile-focus="privacy"
                  @click="enterPrivacy"
                >
                  <LockKeyhole /><span>приватность</span
                  ><ChevronRight class="chevron" />
                </button>
                <button
                  class="row"
                  data-profile-focus="notifications"
                  @click="navigate('notifications')"
                >
                  <BellOff /><span>уведомления</span><small>выкл.</small
                  ><ChevronRight class="chevron" />
                </button>
                <button
                  class="row"
                  data-profile-focus="sessions"
                  @click="navigate('sessions')"
                >
                  <MonitorSmartphone /><span>устройства и сеансы</span
                  ><ChevronRight class="chevron" />
                </button>
                <button
                  class="row"
                  aria-label="оформление"
                  data-profile-focus="appearance"
                  @click="enterAppearance"
                >
                  <SunMoon /><span>оформление</span
                  ><small>{{ themeLabel }}</small
                  ><ChevronRight class="chevron" />
                </button>
              </Section>
              <Section class="last-action logout-section">
                <button
                  class="row danger"
                  :disabled="loggingOut"
                  @click="requestLogout"
                >
                  <LogOut /><span>выйти из аккаунта</span>
                </button>
              </Section>
              <p v-if="logoutError" class="form-error" role="alert">
                {{ logoutError }}
              </p>
            </template>
            <template #controls>
              <form
                v-if="flowPage === 'edit'"
                class="body-stack edit profile-edit-form"
                @submit.prevent="dirtyPage() ? saveEdit() : back(true)"
                novalidate
              >
                <slot v-if="groupEditor" name="group-fields" :busy="busy" />
                <Section
                  v-else
                  class="edit-fields"
                  :data-name-error="!!nameError"
                  :data-username-error="!!usernameError"
                  animate-height
                >
                  <div>
                    <label for="profile-name">имя</label
                    ><input
                      id="profile-name"
                      v-model="draftName"
                      data-ui-field="text"
                      autocomplete="off"
                      required
                      minlength="1"
                      maxlength="64"
                      :readonly="busy"
                      :aria-invalid="!!nameError"
                      :aria-describedby="
                        nameError ? 'profile-name-error' : undefined
                      "
                      @input="nameError = ''"
                    />
                    <p
                      v-if="nameError"
                      id="profile-name-error"
                      class="ui-field-error"
                      role="alert"
                    >
                      {{ nameError }}
                    </p>
                  </div>
                  <div>
                    <label for="profile-nick">ник</label>
                    <div class="nick-field">
                      <span aria-hidden="true">@</span
                      ><input
                        id="profile-nick"
                        data-ui-field="text"
                        autocomplete="off"
                        autocapitalize="none"
                        spellcheck="false"
                        :value="draftNick"
                        :aria-invalid="!!usernameError"
                        aria-describedby="profile-nick-info"
                        @input="inputNick"
                      />
                    </div>
                    <p
                      v-if="usernameError"
                      id="profile-nick-info"
                      class="ui-field-error"
                      role="alert"
                    >
                      {{ usernameError }}
                    </p>
                    <p v-else id="profile-nick-info" class="hint">
                      {{
                        settings?.privacy.who_can_find_by_username === "NOBODY"
                          ? "поиск по нику отключён в настройках приватности."
                          : "по нику тебя смогут найти другие пользователи"
                      }}
                    </p>
                    <p
                      v-if="
                        draftNick.trim().toLowerCase() !==
                          (profile.username ?? '') && !usernameError
                      "
                      class="hint"
                    >
                      после смены ника старый qr-код перестанет работать
                    </p>
                  </div>
                  <div>
                    <label id="birth-label" for="birth">день рождения</label
                    ><button
                      id="birth"
                      data-profile-focus="birthday"
                      class="birthday-line"
                      type="button"
                      data-ui-field="text"
                      aria-labelledby="birth-label birth-value"
                      @click="navigate('birthday')"
                    >
                      <span
                        id="birth-value"
                        :class="{ 'date-empty': !draftBirthday }"
                        >{{
                          birthdayText(draftBirthday) || "выбрать дату"
                        }}</span
                      ><ChevronRight class="chevron" aria-hidden="true" />
                    </button>
                  </div>
                  <div>
                    <label for="profile-bio"
                      >о себе<small aria-hidden="true"
                        >{{ draftBio.length }} / 255</small
                      ></label
                    ><textarea
                      id="profile-bio"
                      data-ui-field="multiline"
                      v-model="draftBio"
                      maxlength="255"
                      :readonly="busy"
                    />
                  </div>
                </Section>
                <footer class="action-dock">
                  <button
                    class="primary"
                    data-ui-button="primary"
                    type="submit"
                    :disabled="saveBlocked"
                  >
                    {{
                      busy ? "сохраняем…" : dirtyPage() ? "сохранить" : "готово"
                    }}
                  </button>
                </footer>
              </form>
              <BackgroundEditor
                v-else
                ref="bannerEditor"
                :profile="profile"
                :read-avatar="readAvatar"
                :read-banner="readBanner"
                :initial="profile.banner"
                :initial-draft="bannerDraft"
                :preview="croppedUrl"
                :banner-source="
                  bannerCrop && sourceUrl
                    ? { url: sourceUrl, crop: bannerCrop }
                    : undefined
                "
                :file-selected="!!bannerCrop"
                :can-recrop="
                  !!profile.banner_source_key ||
                  profile.banner?.kind === 'collection'
                "
                external-preview
                :busy="saveBlocked"
                @save="saveBanner"
                @save-file="commitBanner"
                @remove="confirmation = 'banner'"
                @file="bannerPicker?.click()"
                @drop="chooseBanner"
                @collection="
                  collectionSelection = undefined;
                  navigate('collection');
                "
                @recrop="recropBanner"
              />
            </template>
          </ProfileCard>
          <BirthdayEditor
            v-else-if="page === 'birthday'"
            ref="dateEditor"
            :date="
              (stack.includes('edit') ? draftBirthday : profile.birthday) ??
              undefined
            "
            :in-edit="stack.includes('edit')"
            @submit="changeBirthday"
            @remove="confirmation = 'birthday'"
          />
          <div
            v-else-if="page === 'photo'"
            class="body-stack photo"
            @dragover.prevent
            @drop.prevent="selectDroppedPhoto($event)"
          >
            <component
              :is="croppedUrl || profile.avatar_key ? 'button' : 'div'"
              class="zoom-avatar"
              type="button"
              :aria-label="
                croppedUrl || profile.avatar_key
                  ? 'открыть фото профиля'
                  : undefined
              "
              @click="
                (croppedUrl || profile.avatar_key) &&
                openPhoto($event.currentTarget as HTMLElement)
              "
            >
              <ChatAvatar
                :name="profile.display_name"
                :identity="profile.user_id"
                :src="croppedUrl || undefined"
                :profile-avatar-key="
                  croppedUrl ? undefined : profile.avatar_key
                "
                :read-profile-avatar="readAvatar"
                class="large-photo"
              />
            </component>
            <div class="center">
              <button
                class="primary"
                data-ui-button="primary"
                data-profile-focus="choose-photo"
                @click="picker?.click()"
              >
                <ImagePlus />{{
                  profile.avatar_key ? "заменить фото" : "выбрать фото"
                }}
              </button>
              <p class="hint">jpg, png или webp до 5 мб</p>
            </div>
            <button
              v-if="profile.avatar_key"
              class="row"
              data-profile-focus="recrop"
              @click="recrop"
            >
              <Crop /><span>изменить кадр</span><ChevronRight class="chevron" />
            </button>
            <button
              v-if="profile.avatar_key"
              class="row danger"
              @click="confirmation = 'avatar'"
            >
              <Trash2 /><span>удалить фото</span>
            </button>
            <footer v-if="cropped" class="action-dock">
              <button
                data-ui-button="primary"
                class="primary"
                :disabled="saveBlocked"
                @click="commitAvatar()"
              >
                {{ busy ? "сохраняем…" : "сохранить фото" }}
              </button>
            </footer>
          </div>
          <div v-else-if="page === 'crop'" class="body-stack framing">
            <AvatarFrame
              :key="sourceUrl"
              ref="frame"
              :src="sourceUrl"
              :banner="mediaKind === 'banner'"
              :initial="initialCrop"
              :profile="profile"
              :read-avatar="readAvatar"
              :read-banner="readBanner"
              @ready="cropReady"
              @error="error = 'не удалось открыть изображение'"
            />
            <button
              data-ui-button="secondary"
              @click="
                mediaKind === 'banner' ? bannerPicker?.click() : picker?.click()
              "
            >
              {{
                mediaKind === "banner"
                  ? "выбрать другой баннер"
                  : "выбрать другое фото"
              }}
            </button>
            <footer class="action-dock">
              <button
                class="primary"
                data-ui-button="primary"
                :disabled="!frame?.ready"
                @click="frame?.commit()"
              >
                сохранить {{ mediaKind === "banner" ? "баннер" : "фото" }}
              </button>
            </footer>
          </div>
          <ProfileCollection
            v-else-if="page === 'collection'"
            :profile="profile"
            :read-avatar="readAvatar"
            :read-banner="readBanner"
            :selection="collectionSelection"
            @select="collectionSelection = $event"
            @save="saveCollection"
            @frame="frameCollection"
          />
          <div
            v-else-if="page === 'privacy' && privacy"
            class="body-stack privacy"
          >
            <ProfileCard
              aria-label="как видят другие"
              :profile="previewProfile"
              :read-avatar="readAvatar"
              :read-banner="readBanner"
              allow-media-viewer
              @copy="copy"
            >
              <template #status>
                <p class="peer-status">
                  <PresenceLabel
                    :activity="selfPresence"
                    :pending="presencePending"
                    :now="presenceTime"
                  />
                </p>
              </template>
            </ProfileCard>
            <p class="sample-caption">так тебя видят другие</p>
            <Section class="privacy-options" animate-height>
              <fieldset>
                <legend>кто видит фото</legend>
                <SegmentedControl
                  keyboard
                  label="кто видит фото"
                  :options="scopes"
                  v-model="privacy.who_can_see_avatar"
                />
              </fieldset>
              <fieldset>
                <legend>кто видит баннер</legend>
                <SegmentedControl
                  keyboard
                  label="кто видит баннер"
                  :options="scopes"
                  v-model="bannerVisibility"
                />
              </fieldset>
              <fieldset v-if="profile.birthday">
                <legend>
                  {{
                    profile.birthday.year
                      ? "день рождения"
                      : "кто видит день рождения"
                  }}
                </legend>
                <SegmentedControl
                  keyboard
                  label="день рождения"
                  :options="birthdayScopes"
                  v-model="birthdayVisibility"
                />
              </fieldset>
              <fieldset>
                <legend>кто видит описание</legend>
                <SegmentedControl
                  keyboard
                  label="кто видит описание"
                  :options="scopes"
                  v-model="privacy.who_can_see_bio"
                />
              </fieldset>
              <fieldset>
                <legend>кто может найти по нику</legend>
                <SegmentedControl
                  keyboard
                  label="кто может найти по нику"
                  :options="[
                    { value: 'ALL', label: 'все' },
                    { value: 'NOBODY', label: 'никто' },
                  ]"
                  v-model="privacy.who_can_find_by_username"
                />
                <p
                  v-if="privacy.who_can_find_by_username === 'NOBODY'"
                  class="hint"
                >
                  твой qr-код и ссылка перестанут работать. существующие чаты
                  сохранятся.
                </p>
              </fieldset>
            </Section>
            <footer class="action-dock">
              <button
                class="primary"
                data-ui-button="primary"
                :disabled="saveBlocked || !dirtyPage()"
                @click="savePrivacy"
              >
                сохранить
              </button>
            </footer>
          </div>
          <Appearance
            v-else-if="page === 'appearance'"
            :themes="[...themes]"
            :theme="selectedTheme ?? 'system'"
            :shifting="shiftingTheme || busy || retryBlocked"
            :wallpaper="wallpaper"
            :dirty="dirtyPage()"
            @update:wallpaper="changeWallpaper"
            @theme="(value, option) => emit('theme', value, option)"
            @save="saveAppearance"
          />
          <div
            v-else-if="page === 'qr' && qrState === 'loading'"
            class="body-stack qr-stack qr-loading"
            role="status"
            aria-label="загрузка qr-кода"
            aria-busy="true"
          >
            <div class="qr-art ui-skeleton" aria-hidden="true" />
            <div class="pane-section qr-actions" aria-hidden="true">
              <div v-for="line in 3" :key="line" class="row">
                <span class="ui-skeleton" />
                <span class="ui-skeleton name-skeleton" />
              </div>
            </div>
            <div class="action-dock" aria-hidden="true">
              <div class="ui-skeleton" />
            </div>
          </div>
          <div
            v-else-if="page === 'qr' && qrState === 'error'"
            class="body-stack"
          >
            <button data-ui-button="secondary" type="button" @click="loadQr">
              повторить
            </button>
          </div>
          <ShareCode
            v-else-if="page === 'qr'"
            :person="{ nick: profile.username }"
            :link="qrLink"
            :settings="
              qrStyle(settings?.qr_background ?? DEFAULT_QR_BACKGROUND)
            "
            @visit="$event === 'privacy' ? enterPrivacy() : navigate('qrstyle')"
            @notify="notify"
            @copy="copy"
          />
          <BackgroundEditor
            v-else-if="page === 'qrstyle'"
            ref="bannerEditor"
            :profile="profile"
            :read-avatar="readAvatar"
            :read-banner="readBanner"
            :link="qrLink"
            :initial="settings?.qr_background ?? DEFAULT_QR_BACKGROUND"
            qr
            :busy="saveBlocked"
            @save="saveQr"
          />
          <div
            v-else-if="page === 'notifications'"
            class="body-stack notifications"
          >
            <div class="device">
              <h2>на этом устройстве</h2>
              <p class="hint">
                текст сообщений может быть виден на заблокированном экране.
              </p>
              <button
                data-ui-button="primary"
                @click="notify('пока в разработке')"
              >
                включить уведомления
              </button>
            </div>
            <div class="shared">
              <h2>на всех устройствах</h2>
              <fieldset
                v-for="label in ['звук', 'текст сообщений']"
                :key="label"
              >
                <legend>{{ label }}</legend>
                <SegmentedControl
                  keyboard
                  :label="label"
                  :options="[
                    { value: 'off', label: 'выкл.' },
                    { value: 'on', label: 'вкл.' },
                  ]"
                  model-value="on"
                  @update:model-value="notify('пока в разработке')"
                />
              </fieldset>
            </div>
          </div>
          <div v-else-if="page === 'sessions'" class="body-stack">
            <Section class="privacy-options"
              ><p class="hint">
                управление устройствами и сеансами пока в разработке
              </p></Section
            >
          </div>
          <p v-if="error" class="form-error" role="alert">{{ error }}</p>
        </div>
      </Transition>
    </div>
    <input
      ref="bannerPicker"
      type="file"
      :accept="BANNER_ACCEPT"
      hidden
      @change="selectBanner"
    />
    <input
      ref="picker"
      type="file"
      accept="image/jpeg,image/png,image/webp"
      hidden
      @change="selectPhoto"
    />
    <MediaViewer
      v-if="photoViewer"
      kind="фото"
      label="фото профиля"
      :src="photoViewer.url"
      :thumbnail="photoViewer.thumbnail"
      @closed="closePhoto"
    />
    <dialog
      v-if="confirmation"
      ref="confirmDialog"
      class="modal-card chat-glass confirmation-dialog"
      aria-labelledby="profile-question"
      aria-describedby="profile-consequence"
      @cancel.prevent="confirmation = undefined"
    >
      <h2 id="profile-question">{{ confirmations[confirmation][0] }}</h2>
      <p id="profile-consequence">{{ confirmations[confirmation][1] }}</p>
      <div class="confirmation-actions">
        <button
          type="button"
          data-ui-button="secondary"
          autofocus
          @click="confirmation = undefined"
        >
          {{ confirmation === "discard" ? "вернуться" : "отмена" }}</button
        ><button type="button" data-ui-button="danger" @click="confirm">
          {{ confirmations[confirmation][2] }}
        </button>
      </div>
    </dialog>
  </div>
</template>
