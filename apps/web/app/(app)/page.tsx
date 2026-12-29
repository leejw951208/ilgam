import { QuickAdd } from '@/components/quick-add';
import { TaskList } from '@/components/task-list';
import { TaskScreen } from '@/components/task-screen';
import { Today } from '@/components/today';

export default function MyTasksPage() {
  return (
    <TaskScreen>
      <header className="flex items-baseline gap-3 md:pt-[22px] md:pb-[18px]">
        <h1 className="title">내 업무</h1>
        <Today />
      </header>
      <QuickAdd />
      <TaskList filter={{ assignee: 'me' }} empty="맡은 업무가 없습니다. 위에 할 일을 적어 보세요." />
    </TaskScreen>
  );
}
