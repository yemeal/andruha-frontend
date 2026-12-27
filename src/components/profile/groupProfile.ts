import type { Profile } from "../../api";
import type { Group, GroupProfileChange } from "../../messaging/http";

// Редактору нужны данные для показа и кадрирования, но не реквизиты аккаунта.
export type GroupProfile = Omit<
  Profile,
  "status" | "created_at" | "updated_at"
>;

export function groupProfile(group: Group): GroupProfile {
  return {
    user_id: group.dialogId,
    display_name: group.title,
    username: null,
    is_verified: false,
    version: group.version,
    bio: group.description ?? null,
    avatar_key: group.avatarObjectId,
    avatar_source_key: group.avatarSourceId,
    avatar_crop: group.avatarCrop,
    banner: group.banner,
    banner_source_key: group.bannerSourceId,
    banner_crop: group.bannerCrop,
  };
}

export type GroupEditing = {
  canCustomize: boolean;
  dirty: boolean;
  submit(signal: AbortSignal): Promise<boolean>;
  save(change: GroupProfileChange, signal: AbortSignal): Promise<void>;
  source(kind: "avatar" | "banner", signal: AbortSignal): Promise<Blob>;
};
