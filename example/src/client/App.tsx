export function App() {
  return (
    <main>
      <a href={`${import.meta.env.VITE_API_URL}/docs`}>API docs</a>
      <p>Support: {import.meta.env.VITE_SUPPORT_EMAIL}</p>
    </main>
  );
}
