import React, { useState, useEffect, useRef } from 'react';
import { Play, Pause, SkipForward, Users, MessageSquare, Plus, Music, Search, Loader2, X, AlertCircle } from 'lucide-react';

// --- Firebase Configuration & Initialization ---
import { initializeApp } from 'firebase/app';
import { getAuth, signInAnonymously, signInWithCustomToken, onAuthStateChanged, updateProfile } from 'firebase/auth';
import { getFirestore, collection, doc, setDoc, onSnapshot, addDoc, deleteDoc } from 'firebase/firestore';

const firebaseConfig = typeof __firebase_config !== 'undefined' ? JSON.parse(__firebase_config) : {};
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const appId = typeof __app_id !== 'undefined' ? __app_id : 'default-app-id';

// Paths for public real-time data
const STATE_DOC_PATH = ['artifacts', appId, 'public', 'data', 'jam_state', 'main'];
const CHAT_COL_PATH = ['artifacts', appId, 'public', 'data', 'jam_messages'];
const QUEUE_COL_PATH = ['artifacts', appId, 'public', 'data', 'jam_queue'];

// ==========================================
// 🔴 YOUR LIVE YOUTUBE API KEY
// ==========================================
const YOUTUBE_API_KEY = "AIzaSyCHp5jtSdA00WoHi9x24yGa8fpqptDf_0c"; 

export default function App() {
  const [user, setUser] = useState(null);
  const [nickname, setNickname] = useState('');
  const [isJoined, setIsJoined] = useState(false);

  // App State
  const [roomState, setRoomState] = useState({ videoId: '', isPlaying: false, time: 0, updatedAt: 0, updatedBy: '' });
  const [chatMessages, setChatMessages] = useState([]);
  const [queue, setQueue] = useState([]);
  const [newChatMsg, setNewChatMsg] = useState('');
  const [activeTab, setActiveTab] = useState('chat'); // 'chat' or 'queue'

  // Search State
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [isSearching, setIsSearching] = useState(false);

  // Refs
  const playerRef = useRef(null);
  const isInternalUpdateRef = useRef(false);
  const chatEndRef = useRef(null);
  const searchContainerRef = useRef(null);

  // 1. Authentication Setup
  useEffect(() => {
    const initAuth = async () => {
      try {
        if (typeof __initial_auth_token !== 'undefined' && __initial_auth_token) {
          await signInWithCustomToken(auth, __initial_auth_token);
        } else {
          await signInAnonymously(auth);
        }
      } catch (error) { console.error("Auth error:", error); }
    };
    initAuth();

    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      if (currentUser?.displayName) {
        setNickname(currentUser.displayName);
        setIsJoined(true);
      }
    });
    return () => unsubscribe();
  }, []);

  // 2. Load YouTube IFrame API
  useEffect(() => {
    if (!window.YT) {
      const tag = document.createElement('script');
      tag.src = "https://www.youtube.com/iframe_api";
      const firstScriptTag = document.getElementsByTagName('script')[0];
      firstScriptTag.parentNode.insertBefore(tag, firstScriptTag);
    }
  }, []);

  // 3. Real-time Data Listeners
  useEffect(() => {
    if (!user || !isJoined) return;

    const unsubState = onSnapshot(doc(db, ...STATE_DOC_PATH), (docSnapshot) => {
      if (docSnapshot.exists()) {
        const data = docSnapshot.data();
        setRoomState(data);
        syncPlayerWithState(data);
      }
    }, (error) => console.error(error));

    const unsubChat = onSnapshot(collection(db, ...CHAT_COL_PATH), (snapshot) => {
      const msgs = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      msgs.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
      setChatMessages(msgs);
      setTimeout(() => chatEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 100);
    }, (error) => console.error(error));

    const unsubQueue = onSnapshot(collection(db, ...QUEUE_COL_PATH), (snapshot) => {
      const qItems = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      qItems.sort((a, b) => (a.addedAt || 0) - (b.addedAt || 0));
      setQueue(qItems);
    }, (error) => console.error(error));

    return () => { unsubState(); unsubChat(); unsubQueue(); };
  }, [user, isJoined]);

  // Click outside listener to close search results
  useEffect(() => {
    function handleClickOutside(event) {
      if (searchContainerRef.current && !searchContainerRef.current.contains(event.target)) {
        setSearchResults([]);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);


  // --- Core Sync Logic ---
  const syncPlayerWithState = (state) => {
    if (!playerRef.current || !window.YT || !playerRef.current.seekTo) return;
    if (state.updatedBy === user.uid) return;

    isInternalUpdateRef.current = true;
    const currentLocalTime = playerRef.current.getCurrentTime() || 0;
    const timeSinceUpdate = (Date.now() - state.updatedAt) / 1000;
    const targetTime = state.isPlaying ? state.time + timeSinceUpdate : state.time;

    if (Math.abs(currentLocalTime - targetTime) > 2) {
      playerRef.current.seekTo(targetTime, true);
    }

    state.isPlaying ? playerRef.current.playVideo() : playerRef.current.pauseVideo();
    setTimeout(() => { isInternalUpdateRef.current = false; }, 1000);
  };

  const initOrUpdatePlayer = (videoId) => {
    if (!window.YT || !window.YT.Player) return;

    if (playerRef.current) {
      if (playerRef.current.getVideoData()?.video_id !== videoId) {
        playerRef.current.loadVideoById(videoId);
      }
      return;
    }

    playerRef.current = new window.YT.Player('yt-player', {
      height: '100%', width: '100%', videoId: videoId,
      playerVars: { autoplay: 1, controls: 1, disablekb: 1, rel: 0 },
      events: { onStateChange: onPlayerStateChange }
    });
  };

  useEffect(() => {
    if (roomState.videoId && isJoined) initOrUpdatePlayer(roomState.videoId);
  }, [roomState.videoId, isJoined]);

  const onPlayerStateChange = (event) => {
    if (isInternalUpdateRef.current || !user) return;
    const isPlaying = event.data === window.YT.PlayerState.PLAYING;
    const isPaused = event.data === window.YT.PlayerState.PAUSED;
    const isEnded = event.data === window.YT.PlayerState.ENDED;

    if (isPlaying || isPaused) {
      updateRoomState({ isPlaying: isPlaying, time: playerRef.current.getCurrentTime() });
    }
    if (isEnded) playNextInQueue();
  };

  const updateRoomState = async (updates) => {
    if (!user) return;
    try {
      await setDoc(doc(db, ...STATE_DOC_PATH), {
        ...roomState, ...updates, updatedAt: Date.now(), updatedBy: user.uid
      }, { merge: true });
    } catch (e) { console.error("Failed to update state", e); }
  };

  // --- Actions ---
  const handleJoin = async (e) => {
    e.preventDefault();
    if (!nickname.trim() || !user) return;
    try {
      await updateProfile(user, { displayName: nickname });
      setIsJoined(true);
      await addDoc(collection(db, ...CHAT_COL_PATH), {
        text: `${nickname} joined the jam!`, senderId: 'system', senderName: 'System', createdAt: Date.now()
      });
    } catch (error) { console.error(error); }
  };

  const handleSendMessage = async (e) => {
    e.preventDefault();
    if (!newChatMsg.trim() || !user) return;
    try {
      await addDoc(collection(db, ...CHAT_COL_PATH), {
        text: newChatMsg, senderId: user.uid, senderName: nickname, createdAt: Date.now()
      });
      setNewChatMsg('');
    } catch (e) { console.error(e); }
  };

  // --- SEARCH FUNCTIONALITY ---
  const extractVideoId = (url) => {
    const match = url.match(/(?:youtube\.com\/(?:[^\/]+\/.+\/|(?:v|e(?:mbed)?)\/|.*[?&]v=)|youtu\.be\/)([^"&?\/\s]{11})/);
    return match ? match[1] : null;
  };

  const unescapeHtml = (safe) => {
    if(!safe) return '';
    return safe.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
  };

  const handleSearch = async (e) => {
    e.preventDefault();
    const query = searchQuery.trim();
    if (!query) return;

    // Check if user pasted a direct URL instead of searching
    const directId = extractVideoId(query);
    if (directId) {
      handleAddVideo(directId, "Pasted YouTube Link", `https://img.youtube.com/vi/${directId}/default.jpg`);
      setSearchQuery('');
      setSearchResults([]);
      return;
    }

    setIsSearching(true);

    // Real YouTube API Call
    try {
      const res = await fetch(`https://www.googleapis.com/youtube/v3/search?part=snippet&maxResults=6&q=${encodeURIComponent(query)}&type=video&key=${YOUTUBE_API_KEY}`);
      const data = await res.json();
      
      if (data.error) {
        console.error("YouTube API Error:", data.error.message);
        alert(`API Error: ${data.error.message}`);
        setIsSearching(false);
        return;
      }

      if (data.items) {
        setSearchResults(data.items.map(item => ({
          videoId: item.id.videoId,
          title: unescapeHtml(item.snippet.title),
          channelTitle: item.snippet.channelTitle,
          thumbnail: item.snippet.thumbnails.default.url
        })));
      }
    } catch (err) {
      console.error("Search failed:", err);
    }
    setIsSearching(false);
  };

  const handleAddVideo = async (vidId, title, thumbnail) => {
    if (!vidId || !user) return;
    setSearchQuery('');
    setSearchResults([]);
    
    if (!roomState.videoId) {
      await updateRoomState({ videoId: vidId, isPlaying: true, time: 0 });
    } else {
      try {
        await addDoc(collection(db, ...QUEUE_COL_PATH), {
          videoId: vidId, title: title, thumbnail: thumbnail, addedBy: nickname, addedAt: Date.now()
        });
      } catch (e) { console.error("Failed to add to queue", e); }
    }
  };

  const playNextInQueue = async () => {
    if (queue.length === 0) return;
    const nextSong = queue[0];
    try {
      await updateRoomState({ videoId: nextSong.videoId, isPlaying: true, time: 0 });
      await deleteDoc(doc(db, ...QUEUE_COL_PATH, nextSong.id));
    } catch (e) { console.error("Failed to play next", e); }
  };

  const togglePlayPause = () => {
    if (!playerRef.current) return;
    const isCurrentlyPlaying = playerRef.current.getPlayerState() === window.YT.PlayerState.PLAYING;
    isCurrentlyPlaying ? playerRef.current.pauseVideo() : playerRef.current.playVideo();
    updateRoomState({ isPlaying: !isCurrentlyPlaying, time: playerRef.current.getCurrentTime() });
  };

  // --- Renders ---
  if (!isJoined) {
    return (
      <div className="min-h-screen bg-gray-950 text-white flex flex-col items-center justify-center p-4">
        <div className="bg-gray-900 p-8 rounded-2xl shadow-2xl w-full max-w-md border border-gray-800">
          <div className="flex items-center justify-center mb-8 gap-3 text-emerald-400">
            <Music size={40} />
            <h1 className="text-3xl font-bold tracking-tight">SyncJam</h1>
          </div>
          <p className="text-gray-400 text-center mb-8">Listen to music together in real-time. No sign-up required, just pick a name and hop in.</p>
          <form onSubmit={handleJoin} className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-gray-400 mb-1">Display Name</label>
              <input type="text" value={nickname} onChange={(e) => setNickname(e.target.value)} placeholder="e.g. DJ Alex" required maxLength={20} className="w-full bg-gray-800 border border-gray-700 rounded-xl px-4 py-3 text-white focus:outline-none focus:ring-2 focus:ring-emerald-500 transition-all" />
            </div>
            <button type="submit" disabled={!user || !nickname.trim()} className="w-full bg-emerald-500 hover:bg-emerald-600 disabled:bg-gray-700 text-white font-semibold py-3 px-4 rounded-xl transition-colors flex justify-center items-center gap-2">
              Enter Room
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-950 text-white flex flex-col md:flex-row font-sans">
      
      {/* Left Column: Media Player & Controls */}
      <div className="flex-1 flex flex-col border-r border-gray-800">
        <div className="h-16 border-b border-gray-800 flex items-center px-6 justify-between bg-gray-900/50">
          <div className="flex items-center gap-2 text-emerald-400 font-bold text-xl"><Music size={24} /> SyncJam</div>
          <div className="flex items-center gap-2 text-sm text-gray-400 bg-gray-800 px-3 py-1 rounded-full"><Users size={16} /> <span>{nickname} (You)</span></div>
        </div>

        {/* Video Area */}
        <div className="w-full aspect-video bg-black relative flex-shrink-0 shadow-xl">
          {!roomState.videoId ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center text-gray-500 space-y-4 p-8 text-center">
              <Music size={64} className="opacity-20" />
              <p>The room is quiet. Use the search bar below to add a song!</p>
            </div>
          ) : (
            <div id="yt-player" className="absolute inset-0 z-0 pointer-events-none"></div>
          )}
        </div>

        {/* Custom Controls & Search */}
        <div className="p-6 bg-gray-900 flex-1 flex flex-col relative">
          
          <div className="flex items-center justify-between mb-8 z-10">
            <div className="flex items-center gap-4">
              <button onClick={togglePlayPause} className="bg-emerald-500 hover:bg-emerald-600 text-white rounded-full p-4 transition-transform hover:scale-105 shadow-lg shadow-emerald-500/20">
                {roomState.isPlaying ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
              </button>
              <button onClick={playNextInQueue} className="text-gray-400 hover:text-white p-3 transition-colors">
                <SkipForward size={24} />
              </button>
            </div>
            {roomState.updatedBy && roomState.updatedBy !== user?.uid && (
              <span className="text-xs text-gray-500 italic bg-gray-800 px-3 py-1 rounded-full border border-gray-700">Video synced remotely</span>
            )}
          </div>

          {/* Search Bar Container */}
          <div className="mt-auto relative" ref={searchContainerRef}>
            
            {/* Dropdown Results Overlay */}
            {searchResults.length > 0 && (
              <div className="absolute bottom-full left-0 w-full bg-gray-800 border border-gray-700 rounded-xl shadow-2xl z-50 overflow-hidden mb-2">
                <ul className="max-h-64 overflow-y-auto">
                  {searchResults.map((item, idx) => (
                    <li 
                      key={idx} 
                      onClick={() => handleAddVideo(item.videoId, item.title, item.thumbnail)}
                      className="flex items-center gap-3 p-3 hover:bg-gray-700 cursor-pointer border-b border-gray-700/50 last:border-0 transition-colors"
                    >
                      <img src={item.thumbnail} alt="thumbnail" className="w-12 h-12 object-cover rounded shadow" />
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium text-white truncate">{item.title}</p>
                        <p className="text-xs text-gray-400 truncate">{item.channelTitle}</p>
                      </div>
                      <Plus size={16} className="text-gray-500 flex-shrink-0" />
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Search Input */}
            <form onSubmit={handleSearch} className="relative z-10">
              <label className="block text-sm font-medium text-gray-400 mb-2">Search or paste a YouTube URL</label>
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-gray-500">
                    <Search size={18} />
                  </div>
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="e.g. The Weeknd Blinding Lights..."
                    className="w-full bg-gray-800 border border-gray-700 rounded-xl pl-10 pr-10 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500 transition-all shadow-inner text-white"
                  />
                  {searchQuery && (
                    <button type="button" onClick={() => {setSearchQuery(''); setSearchResults([]);}} className="absolute inset-y-0 right-0 pr-3 flex items-center text-gray-500 hover:text-white">
                      <X size={16} />
                    </button>
                  )}
                </div>
                <button type="submit" disabled={isSearching} className="bg-gray-800 hover:bg-gray-700 text-emerald-400 px-6 rounded-xl font-medium transition-colors flex items-center justify-center min-w-[100px] border border-gray-700">
                  {isSearching ? <Loader2 size={18} className="animate-spin" /> : 'Search'}
                </button>
              </div>
            </form>
          </div>
        </div>
      </div>

      {/* Right Column: Chat & Queue */}
      <div className="w-full md:w-[400px] flex flex-col bg-gray-900 h-[50vh] md:h-screen border-t md:border-t-0 border-gray-800">
        <div className="flex border-b border-gray-800">
          <button onClick={() => setActiveTab('chat')} className={`flex-1 py-4 flex items-center justify-center gap-2 font-medium transition-colors ${activeTab === 'chat' ? 'text-emerald-400 border-b-2 border-emerald-400' : 'text-gray-400 hover:text-gray-200'}`}>
            <MessageSquare size={18} /> Chat
          </button>
          <button onClick={() => setActiveTab('queue')} className={`flex-1 py-4 flex items-center justify-center gap-2 font-medium transition-colors ${activeTab === 'queue' ? 'text-emerald-400 border-b-2 border-emerald-400' : 'text-gray-400 hover:text-gray-200'}`}>
            <Music size={18} /> Queue ({queue.length})
          </button>
        </div>

        {activeTab === 'chat' && (
          <>
            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {chatMessages.map((msg) => (
                <div key={msg.id} className={`flex flex-col ${msg.senderId === user?.uid ? 'items-end' : msg.senderId === 'system' ? 'items-center' : 'items-start'}`}>
                  {msg.senderId === 'system' ? (
                    <span className="text-xs bg-gray-800 text-gray-400 px-3 py-1 rounded-full mt-2">{msg.text}</span>
                  ) : (
                    <div className={`max-w-[85%] rounded-2xl px-4 py-2 ${msg.senderId === user?.uid ? 'bg-emerald-600 text-white rounded-br-none' : 'bg-gray-800 text-gray-200 rounded-bl-none'}`}>
                      {msg.senderId !== user?.uid && <div className="text-xs text-gray-400 mb-1 font-medium">{msg.senderName}</div>}
                      <div className="text-sm break-words">{msg.text}</div>
                    </div>
                  )}
                </div>
              ))}
              <div ref={chatEndRef} />
            </div>
            <form onSubmit={handleSendMessage} className="p-4 bg-gray-900 border-t border-gray-800">
              <input type="text" value={newChatMsg} onChange={(e) => setNewChatMsg(e.target.value)} placeholder="Type a message..." className="w-full bg-gray-800 border-none rounded-xl px-4 py-3 text-sm focus:outline-none focus:ring-1 focus:ring-emerald-500 text-white placeholder-gray-500" />
            </form>
          </>
        )}

        {activeTab === 'queue' && (
          <div className="flex-1 overflow-y-auto p-4">
            {queue.length === 0