# Task Manager - Management All-in-one 2026

A comprehensive task management application built with **Next.js** (frontend) and **Node.js/Express** (backend) with SQLite database.

## Features

- **Project view** - Spreadsheet-style project task grid with inline editing, column resizing, and row selection
- **Calendar View** - Monthly calendar showing tasks by deadline
- **Kanban View** - Drag-and-drop board grouped by status
- **Sidebar Navigation** - Hierarchical project tree with sections, folders, and projects
- **Toolbar** - Add Record, Customize Fields, Filter, Group By, Sort, Row Height controls
- **CRUD Operations** - Create, read, update, delete tasks and categories
- **Priority & Status Badges** - Color-coded badges (Important/Normal/Low, Completed/In process/Stalled/Todo)
- **Inline Editing** - Double-click any cell to edit directly
- **Filtering & Sorting** - Filter by any field, sort ascending/descending
- **Grouping** - Group tasks by priority, status, or project

## Tech Stack

- **Frontend**: Next.js 16, React, TypeScript, Tailwind CSS, Lucide Icons
- **Backend**: Node.js, Express, better-sqlite3
- **Database**: SQLite

## Getting Started

### Prerequisites

- Node.js 20+
- npm

### Installation

1. Install backend dependencies:

```bash
cd backend
npm install
```

2. Install frontend dependencies:

```bash
cd frontend
npm install
```

### Running the Application

1. Start the backend server (port 4000):

```bash
cd backend
npm run dev
```

2. In a new terminal, start the frontend (port 3000):

```bash
cd frontend
npm run dev
```

3. Open http://localhost:3000 in your browser.

## Project Structure

```
AIMaver/
├── backend/
│   ├── server.js          # Express API server
│   ├── database.js        # SQLite database setup & seed data
│   └── package.json
├── frontend/
│   ├── src/
│   │   ├── app/
│   │   │   ├── page.tsx       # Main page
│   │   │   ├── layout.tsx     # Root layout
│   │   │   └── globals.css    # Global styles
│   │   ├── components/
│   │   │   ├── Sidebar.tsx        # Left sidebar navigation
│   │   │   ├── Header.tsx         # Top header with tabs
│   │   │   ├── Toolbar.tsx        # Action toolbar
│   │   │   ├── ProjectTaskTable.tsx  # Spreadsheet-style project task grid
│   │   │   ├── CalendarView.tsx   # Calendar view
│   │   │   ├── KanbanView.tsx     # Kanban board view
│   │   │   └── AddTaskModal.tsx   # New task dialog
│   │   ├── lib/
│   │   │   └── api.ts        # API client
│   │   └── types/
│   │       └── index.ts      # TypeScript types
│   └── package.json
└── README.md
```

## API Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | /api/categories | List all categories |
| POST | /api/categories | Create category |
| PUT | /api/categories/:id | Update category |
| DELETE | /api/categories/:id | Delete category |
| GET | /api/tasks | List tasks (supports query filters) |
| POST | /api/tasks | Create task |
| PUT | /api/tasks/:id | Update task |
| DELETE | /api/tasks/:id | Delete task |
| POST | /api/tasks/reorder | Reorder tasks |
| GET | /api/stats | Get task statistics |
