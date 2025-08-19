const express = require('express');
const mongoose = require('mongoose');
const multer = require('multer');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const path = require('path');
var cors = require('cors')
const fs = require('fs');
const crypto = require('crypto');
require('dotenv').config();

const app = express();
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'your-super-secret-jwt-key';
const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost:27017/backup_db';
app.use(cors())
// Middleware
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

// Create uploads directory if it doesn't exist
const uploadsDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadsDir)) {
    fs.mkdirSync(uploadsDir, { recursive: true });
}

// MongoDB Connection
mongoose.connect(MONGODB_URI, {
    useNewUrlParser: true,
    useUnifiedTopology: true,
})
.then(() => console.log('Connected to MongoDB'))
.catch(err => console.error('MongoDB connection error:', err));

// Schemas
const DeviceSchema = new mongoose.Schema({
    deviceToken: { type: String, required: true, unique: true },
    deviceId: { type: String, required: true },
    deviceName: String,
    platform: String,
    appVersion: String,
    createdAt: { type: Date, default: Date.now },
    lastActive: { type: Date, default: Date.now }
});

const ContactSchema = new mongoose.Schema({
    deviceToken: { type: String, required: true },
    contactId: String,
    name: String,
    phoneNumbers: [String],
    emails: [String],
    createdAt: { type: Date, default: Date.now },
    updatedAt: { type: Date, default: Date.now }
});

const MediaSchema = new mongoose.Schema({
    deviceToken: {
        type: String,
        required: true,
        index: true
    },
    category: {
        type: String,
        enum: ['photo', 'video', 'audio', 'document', 'archive', 'other'],
        required: true,
        default: 'other'
    },
    type: {
        type: String, // Original field for backward compatibility
        default: 'unknown'
    },
    mimeType: {
        type: String,
        required: true,
        default: 'application/octet-stream'
    },
    filename: {
        type: String,
        required: true
    },
    originalName: {
        type: String,
        required: true
    },
    size: {
        type: Number,
        required: true,
        min: 0
    },
    localPath: {
        type: String,
        required: true
    },
    uploadedAt: {
        type: Date,
        default: Date.now,
        index: true
    },
    metadata: {
        fieldName: String,
        encoding: String,
        width: Number,    // For images/videos
        height: Number,   // For images/videos
        duration: Number, // For audio/videos (in seconds)
        pages: Number,    // For documents
        // Add more metadata fields as needed
    },
    // Optional: Cloud storage info if you move to cloud later
    cloudUrl: String,
    cloudProvider: String,
    // Optional: Thumbnail/preview info
    thumbnailPath: String,
    previewUrl: String,
    // Optional: Processing status
    processed: {
        type: Boolean,
        default: false
    },
    processedAt: Date
}, {
    timestamps: true // Adds createdAt and updatedAt automatically
});

const BackupSessionSchema = new mongoose.Schema({
    sessionId: {
        type: String,
        required: true,
        unique: true,
        index: true
    },
    deviceToken: {
        type: String,
        required: true,
        index: true
    },
    type: {
        type: String,
        enum: ['full', 'incremental', 'selective'],
        default: 'full'
    },
    status: {
        type: String,
        enum: ['started', 'in_progress', 'contacts_complete', 'media_complete', 'completed', 'failed', 'cancelled'],
        default: 'started'
    },
    stats: {
        // Existing stats
        totalContacts: { type: Number, default: 0 },
        totalPhotos: { type: Number, default: 0 },
        totalVideos: { type: Number, default: 0 },
        processedContacts: { type: Number, default: 0 },
        processedPhotos: { type: Number, default: 0 },
        processedVideos: { type: Number, default: 0 },
        
        // New stats for additional file types
        totalAudio: { type: Number, default: 0 },
        totalDocuments: { type: Number, default: 0 },
        totalArchives: { type: Number, default: 0 },
        totalOther: { type: Number, default: 0 },
        processedAudio: { type: Number, default: 0 },
        processedDocuments: { type: Number, default: 0 },
        processedArchives: { type: Number, default: 0 },
        processedOther: { type: Number, default: 0 },
        
        // Aggregate stats
        totalFiles: { type: Number, default: 0 },
        processedFiles: { type: Number, default: 0 },
        totalSize: { type: Number, default: 0 }, // in bytes
        processedSize: { type: Number, default: 0 }
    },
    startedAt: {
        type: Date,
        default: Date.now
    },
    completedAt: Date,
    lastActivity: {
        type: Date,
        default: Date.now
    },
    error: String,
    // Optional: Configuration for selective backup
    config: {
        includeContacts: { type: Boolean, default: true },
        includePhotos: { type: Boolean, default: true },
        includeVideos: { type: Boolean, default: true },
        includeAudio: { type: Boolean, default: true },
        includeDocuments: { type: Boolean, default: true },
        includeArchives: { type: Boolean, default: true },
        includeOther: { type: Boolean, default: true },
        maxFileSize: Number, // in bytes
        dateRange: {
            from: Date,
            to: Date
        }
    }
}, {
    timestamps: true
});

// Models
const Device = mongoose.model('Device', DeviceSchema);
const Contact = mongoose.model('Contact', ContactSchema);
const Media = mongoose.model('Media', MediaSchema);
const BackupSession = mongoose.model('BackupSession', BackupSessionSchema);

// Storage configuration
const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        // Create subdirectories based on device token for organization
        const deviceDir = path.join(uploadsDir, req.deviceToken || 'unknown');
        if (!fs.existsSync(deviceDir)) {
            fs.mkdirSync(deviceDir, { recursive: true });
        }
        cb(null, deviceDir);
    },
    filename: (req, file, cb) => {
        // Generate unique filename while preserving original extension
        const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
        const ext = path.extname(file.originalname) || '.bin'; // Default to .bin if no extension
        cb(null, `${file.fieldname}-${uniqueSuffix}${ext}`);
    }
});

// File filter - Allow ALL file types (remove restrictions)
const fileFilter = (req, file, cb) => {
    // Accept all files
    cb(null, true);
    
    // Optional: Log file info for debugging
    console.log('Uploading file:', {
        originalName: file.originalname,
        mimeType: file.mimetype,
        fieldName: file.fieldname
    });
};

// Multer configuration with increased limits
const upload = multer({
    storage: storage,
    fileFilter: fileFilter,
    limits: {
        fileSize: 500 * 1024 * 1024, // 500MB per file
        files: 100, // Maximum 100 files per request
        fields: 20, // Maximum 20 non-file fields
        fieldNameSize: 200, // Maximum field name size
        fieldSize: 10 * 1024 * 1024, // 10MB for field values
    }
});

// Alternative: Memory storage (if you want to process files in memory)
const memoryUpload = multer({
    storage: multer.memoryStorage(),
    fileFilter: fileFilter,
    limits: {
        fileSize: 500 * 1024 * 1024,
        files: 50,
    }
});

// Middleware to verify device token
const verifyDeviceToken = async (req, res, next) => {
    try {
        const token = req.headers['x-device-token'] || req.headers.authorization?.replace('Bearer ', '');
        
        if (!token) {
            return res.status(401).json({ error: 'Device token required' });
        }

        const device = await Device.findOne({ deviceToken: token });
        if (!device) {
            return res.status(401).json({ error: 'Invalid device token' });
        }

        // Update last active
        device.lastActive = new Date();
        await device.save();

        req.deviceToken = token;
        req.device = device;
        next();
    } catch (error) {
        console.error('Token verification error:', error);
        res.status(401).json({ error: 'Invalid token' });
    }
};

// Routes

// 1. Register/Update Device
app.post('/api/device/register', async (req, res) => {
  console.log("call")
    try {
        const { deviceId, deviceName, platform, appVersion } = req.body;

        if (!deviceId) {
            return res.status(400).json({ error: 'Device ID is required' });
        }

        // Generate unique device token
        const deviceToken = crypto.randomBytes(32).toString('hex');

        // Check if device already exists
        let device = await Device.findOne({ deviceId });
        
        if (device) {
            // Update existing device
            device.deviceToken = deviceToken;
            device.deviceName = deviceName || device.deviceName;
            device.platform = platform || device.platform;
            device.appVersion = appVersion || device.appVersion;
            device.lastActive = new Date();
            await device.save();
        } else {
            // Create new device
            device = new Device({
                deviceToken,
                deviceId,
                deviceName,
                platform,
                appVersion
            });
            await device.save();
        }

        res.json({ deviceToken, message: 'Device registered successfully' });
    } catch (error) {
        console.error('Device registration error:', error);
        res.status(500).json({ error: 'Failed to register device' });
    }
});

// 2. Start Backup Session
app.post('/api/backup/start', verifyDeviceToken, async (req, res) => {
  console.log("call")
    try {
        const { type = 'full', totalContacts = 0, totalPhotos = 0, totalVideos = 0 } = req.body;
        
        const sessionId = crypto.randomBytes(16).toString('hex');
        
        const session = new BackupSession({
            deviceToken: req.deviceToken,
            sessionId,
            type,
            stats: {
                totalContacts,
                totalPhotos,
                totalVideos
            }
        });

        await session.save();

        res.json({ 
            sessionId, 
            message: 'Backup session started',
            stats: session.stats 
        });
    } catch (error) {
        console.error('Start backup error:', error);
        res.status(500).json({ error: 'Failed to start backup session' });
    }
});

// 3. Backup Contacts
app.post('/api/backup/contacts', verifyDeviceToken, async (req, res) => {
    console.log('Received contacts backup request:', req.body.contacts, {
        sessionId: req.body.sessionId,
        contactCount: req.body.contacts ? req.body.contacts.length : 0
    });

    try {
        const { sessionId, contacts } = req.body;

        // Validation
        if (!sessionId) {
            return res.status(400).json({ error: 'Session ID is required' });
        }

        if (!contacts || !Array.isArray(contacts)) {
            return res.status(400).json({ error: 'Contacts array is required' });
        }

        // Find backup session
        const session = await BackupSession.findOne({ 
            sessionId, 
            deviceToken: req.deviceToken 
        });

        if (!session) {
            return res.status(404).json({ error: 'Backup session not found' });
        }

        // Clear existing contacts for full backup (optional - do this only once)
        if (session.type === 'full' && session.stats.processedContacts === 0) {
            await Contact.deleteMany({ deviceToken: req.deviceToken });
            console.log('Cleared existing contacts for full backup');
        }

        // Prepare contact documents for bulk insert
        const contactDocs = contacts.map(contact => ({
            deviceToken: req.deviceToken,
            contactId: contact.id || contact.lookupKey || `temp_${Date.now()}_${Math.random()}`,
            name: contact.name || contact.displayName || 'Unknown',
            phoneNumbers: contact.phoneNumbers || [],
            emails: contact.emails || [],
            createdAt: new Date(),
            updatedAt: new Date()
        })).filter(contact => contact.name !== 'Unknown' || contact.phoneNumbers.length > 0);

        // Bulk insert with better error handling
        let insertedCount = 0;
        if (contactDocs.length > 0) {
            try {
                // Use insertMany with ordered: false for better performance
                const result = await Contact.insertMany(contactDocs, { 
                    ordered: false,
                    rawResult: true 
                });
                insertedCount = result.insertedCount || contactDocs.length;
            } catch (insertError) {
                // Handle duplicate key errors gracefully
                if (insertError.code === 11000) {
                    console.log('Some contacts already exist, continuing...');
                    // Count successful inserts from the error details
                    insertedCount = insertError.result?.nInserted || 0;
                } else {
                    throw insertError;
                }
            }
        }

        // Update session stats atomically
        const updatedSession = await BackupSession.findOneAndUpdate(
            { sessionId, deviceToken: req.deviceToken },
            { 
                $inc: { 'stats.processedContacts': insertedCount },
                $set: { 
                    status: 'in_progress',
                    lastActivity: new Date()
                }
            },
            { new: true }
        );

        console.log(`Successfully processed ${insertedCount} contacts`);

        res.json({ 
            message: `${insertedCount} contacts backed up successfully`,
            processed: insertedCount,
            totalRequested: contacts.length,
            sessionId: sessionId
        });

    } catch (error) {
        console.error('Backup contacts error:', error);
        
        // Try to update session with error status
        try {
            await BackupSession.findOneAndUpdate(
                { sessionId: req.body.sessionId, deviceToken: req.deviceToken },
                { 
                    status: 'failed',
                    error: error.message,
                    lastActivity: new Date()
                }
            );
        } catch (updateError) {
            console.error('Failed to update session status:', updateError);
        }

        res.status(500).json({ 
            error: 'Failed to backup contacts',
            details: process.env.NODE_ENV === 'development' ? error.message : 'Internal server error'
        });
    }
});

// 4. Backup Media Files
app.post('/api/backup/media', verifyDeviceToken, upload.array('media', 100), async (req, res) => {
    try {
        const { sessionId } = req.body;
        const files = req.files;

        console.log('Media backup request:', {
            sessionId,
            fileCount: files ? files.length : 0,
            files: files ? files.map(f => ({ name: f.originalname, type: f.mimetype, size: f.size })) : []
        });

        if (!sessionId) {
            return res.status(400).json({ error: 'Session ID is required' });
        }

        if (!files || files.length === 0) {
            return res.status(400).json({ error: 'No media files provided' });
        }

        const session = await BackupSession.findOne({ sessionId, deviceToken: req.deviceToken });
        if (!session) {
            return res.status(404).json({ error: 'Backup session not found' });
        }

        // Helper function to determine file category
        const getFileCategory = (mimeType, originalName) => {
            if (!mimeType && !originalName) return 'unknown';
            
            const mime = (mimeType || '').toLowerCase();
            const ext = originalName ? path.extname(originalName).toLowerCase() : '';
            
            // Images
            if (mime.startsWith('image/') || ['.jpg', '.jpeg', '.png', '.gif', '.bmp', '.webp', '.svg', '.ico', '.tiff', '.tif'].includes(ext)) {
                return 'photo';
            }
            
            // Videos
            if (mime.startsWith('video/') || ['.mp4', '.avi', '.mkv', '.mov', '.wmv', '.flv', '.webm', '.m4v', '.3gp'].includes(ext)) {
                return 'video';
            }
            
            // Audio
            if (mime.startsWith('audio/') || ['.mp3', '.wav', '.flac', '.aac', '.ogg', '.wma', '.m4a'].includes(ext)) {
                return 'audio';
            }
            
            // Documents
            if (mime.includes('pdf') || mime.includes('document') || mime.includes('text') || 
                ['.pdf', '.doc', '.docx', '.txt', '.rtf', '.odt'].includes(ext)) {
                return 'document';
            }
            
            // Archives
            if (mime.includes('zip') || mime.includes('rar') || 
                ['.zip', '.rar', '.7z', '.tar', '.gz'].includes(ext)) {
                return 'archive';
            }
            
            // Default
            return 'other';
        };

        // Process uploaded files
        const mediaDocs = files.map(file => {
            const category = getFileCategory(file.mimetype, file.originalname);
            
            return {
                deviceToken: req.deviceToken,
                category: category, // 'photo', 'video', 'audio', 'document', 'archive', 'other'
                type: file.mimetype || 'application/octet-stream',
                filename: file.filename,
                originalName: file.originalname || 'unknown',
                size: file.size,
                mimeType: file.mimetype,
                localPath: file.path,
                uploadedAt: new Date(),
                metadata: {
                    fieldName: file.fieldname,
                    encoding: file.encoding,
                    // Add more metadata as needed
                }
            };
        });

        // Save to database with error handling
        let savedCount = 0;
        try {
            await Media.insertMany(mediaDocs, { ordered: false });
            savedCount = mediaDocs.length;
        } catch (insertError) {
            // Handle partial success
            if (insertError.writeErrors) {
                savedCount = mediaDocs.length - insertError.writeErrors.length;
                console.warn(`Inserted ${savedCount}/${mediaDocs.length} files, ${insertError.writeErrors.length} failed`);
            } else {
                throw insertError;
            }
        }

        // Update session stats by category
        const categoryStats = mediaDocs.reduce((acc, doc) => {
            acc[doc.category] = (acc[doc.category] || 0) + 1;
            return acc;
        }, {});

        // Update session with atomic operation
        const updateQuery = {};
        if (categoryStats.photo) updateQuery['stats.processedPhotos'] = categoryStats.photo;
        if (categoryStats.video) updateQuery['stats.processedVideos'] = categoryStats.video;
        if (categoryStats.audio) updateQuery['stats.processedAudio'] = categoryStats.audio;
        if (categoryStats.document) updateQuery['stats.processedDocuments'] = categoryStats.document;
        if (categoryStats.archive) updateQuery['stats.processedArchives'] = categoryStats.archive;
        if (categoryStats.other) updateQuery['stats.processedOther'] = categoryStats.other;

        await BackupSession.findOneAndUpdate(
            { sessionId, deviceToken: req.deviceToken },
            { 
                $inc: updateQuery,
                $set: { 
                    status: 'in_progress',
                    lastActivity: new Date()
                }
            }
        );

        res.json({ 
            message: `${savedCount} files backed up successfully`,
            processed: savedCount,
            total: files.length,
            breakdown: categoryStats,
            sessionId
        });

    } catch (error) {
        console.error('Backup media error:', error);
        
        // Clean up uploaded files on error (optional)
        if (req.files) {
            req.files.forEach(file => {
                if (file.path && fs.existsSync(file.path)) {
                    fs.unlink(file.path, (err) => {
                        if (err) console.error('Error cleaning up file:', file.path, err);
                    });
                }
            });
        }

        res.status(500).json({ 
            error: 'Failed to backup media files',
            details: process.env.NODE_ENV === 'development' ? error.message : 'Internal server error'
        });
    }
});

// 5. Complete Backup Session
app.post('/api/backup/complete', verifyDeviceToken, async (req, res) => {
    try {
        const { sessionId } = req.body;

        if (!sessionId) {
            return res.status(400).json({ error: 'Session ID is required' });
        }

        const session = await BackupSession.findOne({ sessionId, deviceToken: req.deviceToken });
        if (!session) {
            return res.status(404).json({ error: 'Backup session not found' });
        }

        session.status = 'completed';
        session.completedAt = new Date();
        await session.save();

        res.json({ 
            message: 'Backup completed successfully',
            stats: session.stats,
            duration: session.completedAt - session.startedAt
        });
    } catch (error) {
        console.error('Complete backup error:', error);
        res.status(500).json({ error: 'Failed to complete backup' });
    }
});

// 6. Get Backup Status
app.get('/api/backup/status/:sessionId', verifyDeviceToken, async (req, res) => {
    try {
        const { sessionId } = req.params;

        const session = await BackupSession.findOne({ sessionId, deviceToken: req.deviceToken });
        if (!session) {
            return res.status(404).json({ error: 'Backup session not found' });
        }

        res.json(session);
    } catch (error) {
        console.error('Get backup status error:', error);
        res.status(500).json({ error: 'Failed to get backup status' });
    }
});

// 7. Get Dashboard Stats
app.get('/api/dashboard/stats', verifyDeviceToken, async (req, res) => {
    try {
        const [contactCount, photoCount, videoCount, lastBackup] = await Promise.all([
            Contact.countDocuments({ deviceToken: req.deviceToken }),
            Media.countDocuments({ deviceToken: req.deviceToken, type: 'photo' }),
            Media.countDocuments({ deviceToken: req.deviceToken, type: 'video' }),
            BackupSession.findOne({ 
                deviceToken: req.deviceToken, 
                status: 'completed' 
            }).sort({ completedAt: -1 })
        ]);

        res.json({
            totalContacts: contactCount,
            totalPhotos: photoCount,
            totalVideos: videoCount,
            lastBackup: lastBackup ? lastBackup.completedAt : null,
            deviceInfo: req.device
        });
    } catch (error) {
        console.error('Dashboard stats error:', error);
        res.status(500).json({ error: 'Failed to get dashboard stats' });
    }
});

// 8. Get Backup History
app.get('/api/backup/history', verifyDeviceToken, async (req, res) => {
    try {
        const { page = 1, limit = 10 } = req.query;
        
        const backups = await BackupSession.find({ deviceToken: req.deviceToken })
            .sort({ startedAt: -1 })
            .limit(limit * 1)
            .skip((page - 1) * limit);

        const total = await BackupSession.countDocuments({ deviceToken: req.deviceToken });

        res.json({
            backups,
            pagination: {
                page: parseInt(page),
                limit: parseInt(limit),
                total,
                pages: Math.ceil(total / limit)
            }
        });
    } catch (error) {
        console.error('Backup history error:', error);
        res.status(500).json({ error: 'Failed to get backup history' });
    }
});

// 9. Download Media File
app.get('/api/media/:mediaId', verifyDeviceToken, async (req, res) => {
    try {
        const { mediaId } = req.params;

        const media = await Media.findOne({ 
            _id: mediaId, 
            deviceToken: req.deviceToken 
        });

        if (!media) {
            return res.status(404).json({ error: 'Media file not found' });
        }

        if (!fs.existsSync(media.localPath)) {
            return res.status(404).json({ error: 'File not found on server' });
        }

        res.setHeader('Content-Type', media.mimeType);
        res.setHeader('Content-Disposition', `attachment; filename="${media.originalName}"`);
        
        const fileStream = fs.createReadStream(media.localPath);
        fileStream.pipe(res);
    } catch (error) {
        console.error('Download media error:', error);
        res.status(500).json({ error: 'Failed to download media file' });
    }
});

// Error handling middleware
app.use((error, req, res, next) => {
    console.error('Global error handler:', error);
    res.status(500).json({ error: 'Internal server error' });
});

// 404 handler
app.use('*', (req, res) => {
    res.status(404).json({ error: 'Route not found' });
});

// Start server
app.listen(PORT, () => {
    console.log(`Backup API server running on port ${PORT}`);
    console.log(`MongoDB URI: ${MONGODB_URI}`);
});