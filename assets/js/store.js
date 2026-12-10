import { Utils } from './utils.js';

const INITIAL_ACHIEVEMENTS = [
    { id: 'first_task', name: 'İlk Adım', desc: 'İlk görevini tamamla', icon: '🎯', unlocked: false },
    { id: 'task_master', name: 'Görev Ustası', desc: '10 görev tamamla', icon: '⚡', unlocked: false },
    { id: 'habit_starter', name: 'Disiplin Yıldızı', desc: 'İlk alışkanlığını oluştur', icon: '🌱', unlocked: false },
    { id: 'streak_3', name: 'Seri Katil', desc: 'Bir alışkanlıkta 3 günlük seri yap', icon: '🔥', unlocked: false },
    { id: 'focus_ninja', name: 'Odak Üstadı', desc: '1 Pomodoro seansı bitir', icon: '🧘', unlocked: false },
    { id: 'level_5', name: 'Yükselen Yıldız', desc: 'Seviye 5\'e ulaş', icon: '👑', unlocked: false }
];

const DEFAULT_REWARDS = [
    { id: 'r1', title: '1 Saat Oyun Oyna 🎮', xpCost: 100, icon: '🎮' },
    { id: 'r2', title: 'Kahve & Tatlı Molası ☕', xpCost: 50, icon: '☕' },
    { id: 'r3', title: '1 Bölüm Dizi İzle 🎬', xpCost: 80, icon: '🎬' },
    { id: 'r4', title: 'Hafta Sonu Dinlenmesi 🏖️', xpCost: 200, icon: '🏖️' }
];

const DEFAULT_DEMO_TASKS = [
    {
        id: 'demo_1',
        title: 'Zenith Arayüzünü Keşfet',
        category: 'personal',
        priority: 'high',
        status: 'todo',
        dueDate: Utils.toISODateString(),
        notes: 'Görev, Alışkanlık, Takvim ve Odak modlarını incele.',
        subtasks: [
            { id: 's1', text: 'Yeni bir görev ekle', completed: false },
            { id: 's2', text: 'Pomodoro zamanlayıcısını başlat', completed: false }
        ],
        createdAt: new Date().toISOString()
    },
    {
        id: 'demo_2',
        title: 'Haftalık Proje Planlaması',
        category: 'work',
        priority: 'normal',
        status: 'todo',
        dueDate: Utils.toISODateString(),
        notes: 'Öncelikli işleri listele ve takvime ekle.',
        subtasks: [],
        createdAt: new Date().toISOString()
    }
];

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const cleanText = (value, fallback = '', max = 2000) => typeof value === 'string' ? value.slice(0, max) : fallback;
const validId = value => typeof value === 'string' && /^[\w-]{1,100}$/.test(value);
const validDate = value => {
    if (value === '') return true;
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(`${value}T00:00:00Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
};
const validTask = value => isRecord(value) && validId(value.id) && typeof value.title === 'string'
    && ['todo', 'done', 'in-progress'].includes(value.status) && Array.isArray(value.subtasks);
const normalizeState = (base, data) => {
    if (!isRecord(data)) return base;
    const tasks = Array.isArray(data.tasks) ? data.tasks.filter(validTask).slice(0, 10000).map(task => ({
        ...task, title: cleanText(task.title, '', 300), notes: cleanText(task.notes, '', 4000),
        category: cleanText(task.category, 'personal', 40), priority: ['low', 'normal', 'high', 'urgent'].includes(task.priority) ? task.priority : 'normal',
        dueDate: validDate(task.dueDate) ? task.dueDate : '',
        subtasks: task.subtasks.filter(sub => isRecord(sub) && validId(sub.id) && typeof sub.text === 'string').slice(0, 500)
            .map(sub => ({ id: sub.id.slice(0, 100), text: cleanText(sub.text, '', 300), completed: sub.completed === true }))
    })) : base.tasks;
    const habits = Array.isArray(data.habits) ? data.habits.filter(h => isRecord(h) && validId(h.id) && typeof h.title === 'string').slice(0, 10000)
        .map(h => ({ ...h, title: cleanText(h.title, '', 300), icon: cleanText(h.icon, '🌱', 16), category: cleanText(h.category, 'personal', 40),
            streak: Number.isSafeInteger(h.streak) && h.streak >= 0 ? h.streak : 0,
            completedDates: Array.isArray(h.completedDates) ? [...new Set(h.completedDates.filter(validDate))].slice(-5000) : [] })) : base.habits;
    const rewards = Array.isArray(data.rewards) ? data.rewards.filter(r => isRecord(r) && validId(r.id) && typeof r.title === 'string' && Number.isSafeInteger(r.xpCost) && r.xpCost >= 0).slice(0, 1000)
        .map(r => ({ ...r, title: cleanText(r.title, '', 300), icon: cleanText(r.icon, '🎁', 16) })) : base.rewards;
    const journalEntries = isRecord(data.journalEntries) ? Object.fromEntries(Object.entries(data.journalEntries).filter(([date, entry]) => validDate(date) && isRecord(entry))
        .slice(-1000).map(([date, entry]) => [date, { dateStr: date, mood: cleanText(entry.mood, '📝', 16), note: cleanText(entry.note, '', 4000) }])) : base.journalEntries;
    const user = isRecord(data.user) ? data.user : {};
    const settings = isRecord(data.settings) ? data.settings : {};
    return { ...base, user: { ...base.user, name: cleanText(user.name, base.user.name, 80), avatar: cleanText(user.avatar, base.user.avatar, 16) },
        settings: { ...base.settings, theme: ['emerald', 'blue', 'purple', 'red', 'amber'].includes(settings.theme) ? settings.theme : base.settings.theme,
            darkMode: settings.darkMode === true, soundEnabled: settings.soundEnabled !== false }, tasks, habits, rewards, journalEntries,
        activityLog: Array.isArray(data.activityLog) ? data.activityLog.filter(x => isRecord(x) && typeof x.id === 'string' && validDate(x.dateStr)).slice(0, 300) : base.activityLog,
        achievements: Array.isArray(data.achievements)
            ? base.achievements.map(item => ({ ...item, unlocked: data.achievements.some(a => isRecord(a) && a.id === item.id && a.unlocked === true) }))
            : base.achievements,
        xp: Number.isSafeInteger(data.xp) && data.xp >= 0 ? data.xp : base.xp,
        level: Number.isSafeInteger(data.level) && data.level >= 1 ? data.level : base.level };
};

class Store {
    constructor() {
        this.state = {
            user: {
                name: 'Kullanıcı',
                avatar: '⚡'
            },
            tasks: [...DEFAULT_DEMO_TASKS],
            habits: [],
            rewards: [...DEFAULT_REWARDS],
            journalEntries: {},
            activityLog: [],
            achievements: [...INITIAL_ACHIEVEMENTS],
            settings: {
                theme: 'emerald',
                darkMode: false,
                soundEnabled: true
            },
            xp: 0,
            level: 1
        };

        this.listeners = [];
        this.loadFromStorage();
    }

    loadFromStorage() {
        try {
            const saved = localStorage.getItem('zenith_state_v3');
            if (saved) {
                this.state = normalizeState(this.state, JSON.parse(saved));
            }
        } catch (e) {
            console.warn('Storage load fallback:', e);
        }
    }

    saveToStorage() {
        try {
            localStorage.setItem('zenith_state_v3', JSON.stringify(this.state));
        } catch (e) {
            console.error('Storage save error:', e);
        }
    }

    subscribe(listener) {
        this.listeners.push(listener);
        return () => {
            this.listeners = this.listeners.filter(l => l !== listener);
        };
    }

    notify() {
        this.saveToStorage();
        this.listeners.forEach(l => {
            try {
                l(this.state);
            } catch (err) {
                console.error('Listener notification error:', err);
            }
        });
    }

    // User Profile Actions
    updateProfile(updates) {
        this.state.user = { ...this.state.user, ...updates };
        this.notify();
    }

    // Task Actions
    addTask(taskData) {
        const newTask = {
            id: Utils.generateId(),
            title: taskData.title || 'Yeni Görev',
            category: taskData.category || 'personal',
            priority: taskData.priority || 'normal',
            status: taskData.status || 'todo',
            dueDate: taskData.dueDate || '',
            notes: taskData.notes || '',
            subtasks: Array.isArray(taskData.subtasks) ? taskData.subtasks : [],
            createdAt: new Date().toISOString()
        };

        this.state.tasks.unshift(newTask);
        this.notify();
        this.checkAchievements();
        return newTask;
    }

    updateTask(id, updates) {
        const index = this.state.tasks.findIndex(t => t.id === id);
        if (index !== -1) {
            const oldStatus = this.state.tasks[index].status;
            const updated = { ...this.state.tasks[index], ...updates };

            if (updates.status === 'done' && oldStatus !== 'done') {
                updated.completedAt = new Date().toISOString();
                this.logActivity('task_complete');
            }

            this.state.tasks[index] = updated;
            this.notify();
            this.checkAchievements();
        }
    }

    deleteTask(id) {
        const task = this.state.tasks.find(t => t.id === id);
        this.state.tasks = this.state.tasks.filter(t => t.id !== id);
        this.notify();
        return task;
    }

    toggleSubtask(taskId, subtaskId) {
        const task = this.state.tasks.find(t => t.id === taskId);
        if (task && Array.isArray(task.subtasks)) {
            const sub = task.subtasks.find(s => s.id === subtaskId);
            if (sub) {
                sub.completed = !sub.completed;
                this.notify();
            }
        }
    }

    // Habit Actions
    addHabit(habitData) {
        const newHabit = {
            id: Utils.generateId(),
            title: habitData.title || 'Yeni Alışkanlık',
            category: habitData.category || 'personal',
            frequency: habitData.frequency || 'daily',
            icon: habitData.icon || '🔥',
            streak: 0,
            completedDates: [],
            createdAt: new Date().toISOString()
        };

        this.state.habits.unshift(newHabit);
        this.notify();
        this.checkAchievements();
        return newHabit;
    }

    deleteHabit(id) {
        const habit = this.state.habits.find(h => h.id === id);
        this.state.habits = this.state.habits.filter(h => h.id !== id);
        this.notify();
        return habit;
    }

    toggleHabitDate(id, dateStr = Utils.toISODateString()) {
        const habit = this.state.habits.find(h => h.id === id);
        if (!habit) return;

        const dates = habit.completedDates || [];
        const existsIndex = dates.indexOf(dateStr);

        if (existsIndex !== -1) {
            dates.splice(existsIndex, 1);
        } else {
            dates.push(dateStr);
            this.addXP(15);
            this.logActivity('habit_complete');
            if (this.state.settings.soundEnabled) Utils.playChime('success');
        }

        habit.streak = this.calculateStreak(dates);
        habit.completedDates = dates;

        this.notify();
        this.checkAchievements();
    }

    calculateStreak(datesArray = []) {
        if (!datesArray.length) return 0;
        // Set lookups keep this O(n) even for long habit histories; the old
        // version re-scanned the sorted array on every day of the streak.
        const dateSet = new Set(datesArray);

        let streak = 0;
        let checkDate = new Date();

        const todayStr = Utils.toISODateString(checkDate);
        checkDate.setDate(checkDate.getDate() - 1);
        const yesterdayStr = Utils.toISODateString(checkDate);

        if (!dateSet.has(todayStr) && !dateSet.has(yesterdayStr)) {
            return 0;
        }

        let curr = dateSet.has(todayStr) ? new Date() : checkDate;

        while (true) {
            const dateStr = Utils.toISODateString(curr);
            if (dateSet.has(dateStr)) {
                streak++;
                curr.setDate(curr.getDate() - 1);
            } else {
                break;
            }
        }
        return streak;
    }

    // Reward Shop Actions
    addReward(rewardData) {
        const newReward = {
            id: Utils.generateId(),
            title: rewardData.title || 'Özel Ödül',
            xpCost: parseInt(rewardData.xpCost) || 50,
            icon: rewardData.icon || '🎁'
        };
        this.state.rewards.unshift(newReward);
        this.notify();
        return newReward;
    }

    deleteReward(id) {
        this.state.rewards = this.state.rewards.filter(r => r.id !== id);
        this.notify();
    }

    spendXP(amount) {
        if (this.state.xp >= amount) {
            this.state.xp -= amount;
            if (this.state.settings.soundEnabled) Utils.playChime('purchase');
            this.notify();
            return true;
        }
        return false;
    }

    // Daily Journal & Mood Actions
    saveJournalEntry(dateStr, mood, note) {
        this.state.journalEntries = this.state.journalEntries || {};
        this.state.journalEntries[dateStr] = { dateStr, mood, note };
        this.addXP(10); // Reward for daily reflection
        this.notify();
    }

    // Activity Log Helper
    logActivity(type) {
        const logEntry = {
            id: Utils.generateId(),
            type,
            dateStr: Utils.toISODateString(),
            timestamp: Date.now()
        };
        this.state.activityLog.unshift(logEntry);
        if (this.state.activityLog.length > 300) {
            this.state.activityLog = this.state.activityLog.slice(0, 300);
        }
    }

    // XP and Gamification
    addXP(amount) {
        this.state.xp += amount;
        const newLevel = Math.floor(this.state.xp / 100) + 1;
        if (newLevel > this.state.level) {
            this.state.level = newLevel;
            if (this.state.settings.soundEnabled) Utils.playChime('levelUp');
            window.dispatchEvent(new CustomEvent('levelUp', { detail: { level: newLevel } }));
        }
        this.notify();
        this.checkAchievements();
    }

    checkAchievements() {
        const completedTasksCount = this.state.tasks.filter(t => t.status === 'done').length;
        const maxStreak = Math.max(0, ...this.state.habits.map(h => h.streak || 0));

        let changed = false;
        this.state.achievements.forEach(ach => {
            if (ach.unlocked) return;

            let condition = false;
            if (ach.id === 'first_task' && completedTasksCount >= 1) condition = true;
            if (ach.id === 'task_master' && completedTasksCount >= 10) condition = true;
            if (ach.id === 'habit_starter' && this.state.habits.length >= 1) condition = true;
            if (ach.id === 'streak_3' && maxStreak >= 3) condition = true;
            if (ach.id === 'level_5' && this.state.level >= 5) condition = true;

            if (condition) {
                ach.unlocked = true;
                changed = true;
                window.dispatchEvent(new CustomEvent('achievementUnlocked', { detail: ach }));
            }
        });

        if (changed) this.notify();
    }

    exportData() {
        return JSON.stringify(this.state, null, 2);
    }

    importData(jsonString) {
        try {
            const data = JSON.parse(jsonString);
            if (!data || typeof data !== 'object' || Array.isArray(data)) return false;

            // Mirror loadFromStorage's per-field guards so a malformed/tampered
            // backup can't replace a required array/object with a scalar and
            // crash later renders (e.g. tasks.filter on a string).
            this.state = normalizeState(this.state, data);
            this.notify();
            return true;
        } catch (e) {
            console.error('Import error:', e);
        }
        return false;
    }

    resetData() {
        localStorage.removeItem('zenith_state_v3');
        location.reload();
    }

}

export const store = new Store();
