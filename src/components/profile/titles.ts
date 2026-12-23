export const profileTitles = {
  chats: "чаты",
  home: "профиль",
  edit: "редактирование",
  birthday: "день рождения",
  photo: "фото профиля",
  crop: "кадрирование",
  banner: "баннер профиля",
  collection: "коллекция",
  privacy: "приватность",
  appearance: "оформление",
  qr: "мой qr-код",
  qrstyle: "фон qr-кода",
  notifications: "уведомления",
  sessions: "устройства и сеансы",
};

export type ProfilePage = keyof typeof profileTitles;
