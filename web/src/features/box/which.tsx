// اسم الصندوق فوق كل نموذج لمن معه أكثر من صندوق: ما يسجّله يدخل هذا الصندوق وحده
import { myBox } from '@/lib/mybox';

export const WhichBox = () => (myBox() ? <p data-which-box className="mb-0 mt-4 text-lg font-bold"><bdi>{myBox()!.title}</bdi></p> : null);
