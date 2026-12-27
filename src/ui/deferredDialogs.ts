import {
  defineAsyncComponent,
  type AsyncComponentLoader,
  type Component,
} from "vue";
import DialogLoadState from "../components/DialogLoadState.vue";

// Один загрузчик на окно для всех точек входа. На медленном соединении
// показываем состояние загрузки, при ошибке даём вернуться к чату.
function deferredDialog<T extends Component>(loader: AsyncComponentLoader<T>) {
  return defineAsyncComponent({
    loader,
    delay: 250,
    loadingComponent: DialogLoadState,
    errorComponent: DialogLoadState,
  });
}
export const MediaViewer = deferredDialog(
  () => import("../components/MediaViewer.vue"),
);
export const NewChatDialog = deferredDialog(
  () => import("../components/NewChatDialog.vue"),
);
export const SavedSearchDialog = deferredDialog(
  () => import("../components/SavedSearchDialog.vue"),
);
export const UploadConfirmation = deferredDialog(
  () => import("../components/UploadConfirmation.vue"),
);
